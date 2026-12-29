package main

import (
	"bufio"
	"encoding/json"
	"fmt"
	"math"
	"os"
	"path/filepath"
	"sort"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"
	"syscall"
	"time"
	"unsafe"
)

var (
	user32                    = syscall.NewLazyDLL("user32.dll")
	gdi32                     = syscall.NewLazyDLL("gdi32.dll")
	kernel32                  = syscall.NewLazyDLL("kernel32.dll")
	ole32                     = syscall.NewLazyDLL("ole32.dll")
	dwmapi                    = syscall.NewLazyDLL("dwmapi.dll")
	procSetWindowsHookExW     = user32.NewProc("SetWindowsHookExW")
	procCallNextHookEx        = user32.NewProc("CallNextHookEx")
	procUnhookWindowsHookEx   = user32.NewProc("UnhookWindowsHookEx")
	procGetMessageW           = user32.NewProc("GetMessageW")
	procGetCursorPos          = user32.NewProc("GetCursorPos")
	procGetCursorInfo         = user32.NewProc("GetCursorInfo")
	procLoadCursorW           = user32.NewProc("LoadCursorW")
	procLoadImageW            = user32.NewProc("LoadImageW")
	procCopyIcon              = user32.NewProc("CopyIcon")
	procSetSystemCursor       = user32.NewProc("SetSystemCursor")
	procSystemParametersInfoW = user32.NewProc("SystemParametersInfoW")
	procPostQuitMessage       = user32.NewProc("PostQuitMessage")
	procSetWindowPos          = user32.NewProc("SetWindowPos")
	procGetWindowLongPtrW     = user32.NewProc("GetWindowLongPtrW")
	procSetWindowLongPtrW     = user32.NewProc("SetWindowLongPtrW")
	procGetWindow             = user32.NewProc("GetWindow")
	procGetWindowBand         = user32.NewProc("GetWindowBand")
	procSetWinEventHook       = user32.NewProc("SetWinEventHook")
	procUnhookWinEvent        = user32.NewProc("UnhookWinEvent")
	procSetWindowRgn          = user32.NewProc("SetWindowRgn")
	procCreateRectRgn         = gdi32.NewProc("CreateRectRgn")
	procDwmSetWindowAttribute = dwmapi.NewProc("DwmSetWindowAttribute")
	procGetForegroundWindow   = user32.NewProc("GetForegroundWindow")
	procGetWindowThreadProcId = user32.NewProc("GetWindowThreadProcessId")
	procGetWindowRect         = user32.NewProc("GetWindowRect")
	procMonitorFromWindow     = user32.NewProc("MonitorFromWindow")
	procGetMonitorInfoW       = user32.NewProc("GetMonitorInfoW")
	procEnumWindows           = user32.NewProc("EnumWindows")
	procIsWindowVisible       = user32.NewProc("IsWindowVisible")
	procOpenProcess           = kernel32.NewProc("OpenProcess")
	procCloseHandle           = kernel32.NewProc("CloseHandle")
	procWaitForSingleObject   = kernel32.NewProc("WaitForSingleObject")
	procQueryFullProcImgNameW = kernel32.NewProc("QueryFullProcessImageNameW")
	procGetAsyncKeyState      = user32.NewProc("GetAsyncKeyState")
	procCoInitializeEx        = ole32.NewProc("CoInitializeEx")
	procCoCreateInstance      = ole32.NewProc("CoCreateInstance")
)

const (
	WH_KEYBOARD_LL = 13
	WH_MOUSE_LL    = 14
	WM_KEYDOWN     = 0x0100
	WM_KEYUP       = 0x0101
	WM_SYSKEYDOWN  = 0x0104
	WM_SYSKEYUP    = 0x0105
	WM_MOUSEMOVE   = 0x0200
	WM_LBUTTONDOWN = 0x0201
	WM_LBUTTONUP   = 0x0202
	WM_RBUTTONDOWN = 0x0204
	WM_MBUTTONDOWN = 0x0207
	WM_MOUSEWHEEL  = 0x020A

	IDC_IBEAM = 32513
	IDC_HAND  = 32649

	OCR_NORMAL = 32512
	OCR_IBEAM  = 32513
	OCR_HAND   = 32649

	IMAGE_CURSOR    = 2
	LR_LOADFROMFILE = 0x0010
	SPI_SETCURSORS  = 0x0057

	PROCESS_QUERY_LIMITED_INFORMATION = 0x1000
	SYNCHRONIZE                       = 0x00100000
	INFINITE                          = 0xFFFFFFFF
	MONITOR_DEFAULTTONEAREST          = 2
	COINIT_MULTITHREADED              = 0x0
	CLSCTX_ALL                        = 23
)

type POINT struct{ X, Y int32 }
type RECT struct{ Left, Top, Right, Bottom int32 }

type MONITORINFO struct {
	CbSize    uint32
	RcMonitor RECT
	RcWork    RECT
	DwFlags   uint32
}

type MSLLHOOKSTRUCT struct {
	Pt          POINT
	MouseData   uint32
	Flags       uint32
	Time        uint32
	DwExtraInfo uintptr
}

type KBDLLHOOKSTRUCT struct {
	VkCode      uint32
	ScanCode    uint32
	Flags       uint32
	Time        uint32
	DwExtraInfo uintptr
}

type CURSORINFO struct {
	CbSize      uint32
	Flags       uint32
	HCursor     uintptr
	PtScreenPos POINT
}

type MSG struct {
	Hwnd    uintptr
	Message uint32
	WParam  uintptr
	LParam  uintptr
	Time    uint32
	Pt      POINT
}

type GUID struct {
	Data1 uint32
	Data2 uint16
	Data3 uint16
	Data4 [8]byte
}

var (
	CLSID_MMDeviceEnumerator = GUID{0xBCDE0395, 0xE52F, 0x467C, [8]byte{0x8E, 0x3D, 0xC4, 0x57, 0x92, 0x91, 0x69, 0x2E}}
	IID_IMMDeviceEnumerator  = GUID{0xA95664D2, 0x9614, 0x4F35, [8]byte{0xA7, 0x46, 0xDE, 0x8D, 0xB6, 0x36, 0x17, 0xE6}}
	IID_IAudioEndpointVolume = GUID{0x5CDF2C82, 0x841E, 0x4546, [8]byte{0x97, 0x22, 0x0C, 0xF7, 0x40, 0x78, 0x22, 0x9A}}
)

func vtblProc(obj unsafe.Pointer, idx uintptr) uintptr {
	v := *(*uintptr)(obj)
	return *(*uintptr)(unsafe.Pointer(v + idx*unsafe.Sizeof(uintptr(0))))
}

var (
	outMu         sync.Mutex
	outBuf        = bufio.NewWriterSize(os.Stdout, 8192)
	stateMu       sync.Mutex
	curMu         sync.Mutex
	lDown         bool
	lDownX        int32
	lDownY        int32
	dragging      bool
	mouseHook     uintptr
	kbHook        uintptr
	overlayHwnd   atomic.Uintptr
	lastTypingMs  atomic.Int64
	customCurOn   atomic.Bool
	curHandHandle atomic.Uintptr
	curBeamHandle atomic.Uintptr

	hotkeyMu      sync.RWMutex
	hotkeyMap     = map[string]string{} // canonical combo -> action ("toggle","game","cursor","settings")
	recordKeyMode atomic.Bool
	recordKeySeq  atomic.Int64
	lastWinEvMs   atomic.Int64
	vkPressed     [256]bool
)

func emit(line string) {
	outMu.Lock()
	_, _ = outBuf.WriteString(line)
	_ = outBuf.WriteByte('\n')
	_ = outBuf.Flush()
	outMu.Unlock()
}

const (
	GW_HWNDPREV           = 3
	WS_EX_TOPMOST         = 0x00000008
	WS_EX_TRANSPARENT     = 0x00000020
	WS_EX_TOOLWINDOW      = 0x00000080
	WS_EX_APPWINDOW       = 0x00040000
	WS_EX_LAYERED         = 0x00080000
	WS_EX_NOACTIVATE      = 0x08000000
	OVERLAY_WANT_EXSTYLE  = WS_EX_TOPMOST | WS_EX_TRANSPARENT | WS_EX_TOOLWINDOW | WS_EX_LAYERED | WS_EX_NOACTIVATE
	EVENT_SYSTEM_MIN      = 0x0003 // EVENT_SYSTEM_FOREGROUND
	EVENT_SYSTEM_MAX      = 0x0017 // EVENT_SYSTEM_MINIMIZEEND
	WINEVENT_OUTOFCONTEXT = 0x0000
)

// Shift overlay window up by topClip px and physically clip the top strip via SetWindowRgn!
// Also enforces WS_EX_TOOLWINDOW | WS_EX_TOPMOST | WS_EX_NOACTIVATE so Windows never demotes it.
func clipAndRaiseOverlay(h uintptr, x, y, w, height, topClip int32) {
	if h == 0 {
		return
	}
	var policy int32 = 1 // DWMNCRP_DISABLED
	procDwmSetWindowAttribute.Call(h, 2, uintptr(unsafe.Pointer(&policy)), 4)
	gwlStyle := ^uintptr(15)
	gwlExStyle := ^uintptr(19)
	wsPopupVis := uintptr(0x80000000 | 0x10000000 | 0x04000000)
	procSetWindowLongPtrW.Call(h, gwlStyle, wsPopupVis)
	curEx, _, _ := procGetWindowLongPtrW.Call(h, gwlExStyle)
	newEx := (curEx | uintptr(OVERLAY_WANT_EXSTYLE)) &^ uintptr(WS_EX_APPWINDOW)
	procSetWindowLongPtrW.Call(h, gwlExStyle, newEx)
	hwndTop := ^uintptr(0)
	procSetWindowPos.Call(h, hwndTop, uintptr(int(x)), uintptr(int(y)), uintptr(int(w)), uintptr(int(height)), 0x0010|0x0020|0x0200)
	rgn, _, _ := procCreateRectRgn.Call(0, uintptr(int(topClip)), uintptr(int(w)), uintptr(int(height)))
	if rgn != 0 {
		procSetWindowRgn.Call(h, rgn, 1)
	}
}

func hasVisibleSameBandAbove(h uintptr) bool {
	prev := h
	for i := 0; i < 8; i++ {
		p, _, _ := procGetWindow.Call(prev, GW_HWNDPREV)
		if p == 0 {
			return false
		}
		prev = p
		vis, _, _ := procIsWindowVisible.Call(prev)
		if vis == 0 {
			continue
		}
		var band uint32 = 1
		if procGetWindowBand.Find() == nil {
			ok, _, _ := procGetWindowBand.Call(prev, uintptr(unsafe.Pointer(&band)))
			if ok != 0 && band > 1 {
				continue
			}
		}
		return true
	}
	return false
}

func ensureOverlayTopmost(force bool) {
	h := overlayHwnd.Load()
	if h == 0 {
		return
	}
	vis, _, _ := procIsWindowVisible.Call(h)
	if vis == 0 {
		return
	}
	gwlExStyle := ^uintptr(19)
	curEx, _, _ := procGetWindowLongPtrW.Call(h, gwlExStyle)
	styleBroken := (curEx&uintptr(OVERLAY_WANT_EXSTYLE)) != uintptr(OVERLAY_WANT_EXSTYLE) || (curEx&uintptr(WS_EX_APPWINDOW)) != 0
	if styleBroken {
		newEx := (curEx | uintptr(OVERLAY_WANT_EXSTYLE)) &^ uintptr(WS_EX_APPWINDOW)
		procSetWindowLongPtrW.Call(h, gwlExStyle, newEx)
	}
	if force || styleBroken || hasVisibleSameBandAbove(h) {
		hwndTop := ^uintptr(0)
		// Omit SWP_NOSENDCHANGING so DWM always commits the Z-order promotion cleanly
		procSetWindowPos.Call(h, hwndTop, 0, 0, 0, 0, 0x0001|0x0002|0x0010|0x0200)
	}
}

func raisePopupOverlay() {
	ensureOverlayTopmost(true)
}

func winEventProc(hook uintptr, event uint32, hwnd uintptr, idObject int32, idChild int32, thread uint32, ts uint32) uintptr {
	if hwnd != 0 && hwnd != overlayHwnd.Load() {
		now := time.Now().UnixMilli()
		if now-lastWinEvMs.Load() < 55 {
			return 0
		}
		lastWinEvMs.Store(now)
		// Only call SetWindowPos if another visible same-band window actually stepped above us!
		ensureOverlayTopmost(false)
		go func() {
			time.Sleep(50 * time.Millisecond)
			ensureOverlayTopmost(false)
		}()
	}
	return 0
}

func raiseOverlayBurst() {
	go func() {
		for _, d := range []time.Duration{25 * time.Millisecond, 95 * time.Millisecond, 210 * time.Millisecond, 380 * time.Millisecond} {
			time.Sleep(d)
			raisePopupOverlay()
		}
	}()
}

func isModifierVk(vk uint32) bool {
	return vk == 0x10 || vk == 0x11 || vk == 0x12 || vk == 0x5B || vk == 0x5C || (vk >= 0xA0 && vk <= 0xA5)
}

func isNonTypingVk(vk uint32) bool {
	if isModifierVk(vk) {
		return true
	}
	// Exclude volume/media keys (0xAD-0xB7), F1-F24 (0x70-0x87), Esc, PrintScreen, Lock/Pause keys from typing-fade
	if (vk >= 0xAD && vk <= 0xB7) || (vk >= 0x70 && vk <= 0x87) {
		return true
	}
	switch vk {
	case 0x13, 0x14, 0x1B, 0x2C, 0x90, 0x91:
		return true
	}
	return false
}

func getAsyncDown(vk int) bool {
	r, _, _ := procGetAsyncKeyState.Call(uintptr(vk))
	return (uint16(r) & 0x8000) != 0
}

func vkToKeyName(vk uint32) string {
	if vk >= 0x70 && vk <= 0x87 {
		return fmt.Sprintf("F%d", vk-0x70+1)
	}
	if vk >= 0x30 && vk <= 0x39 {
		return string(rune(vk))
	}
	if vk >= 0x41 && vk <= 0x5A {
		return string(rune(vk))
	}
	if vk >= 0x60 && vk <= 0x69 {
		return fmt.Sprintf("NUM%d", vk-0x60)
	}
	switch vk {
	case 0x20:
		return "Space"
	case 0x1B:
		return "Escape"
	case 0x08:
		return "Backspace"
	case 0x2E:
		return "Delete"
	case 0x09:
		return "Tab"
	case 0x0D:
		return "Enter"
	case 0x25:
		return "Left"
	case 0x26:
		return "Up"
	case 0x27:
		return "Right"
	case 0x28:
		return "Down"
	case 0x2D:
		return "Insert"
	case 0x24:
		return "Home"
	case 0x23:
		return "End"
	case 0x21:
		return "PageUp"
	case 0x22:
		return "PageDown"
	case 0xC0:
		return "`"
	case 0xBD:
		return "-"
	case 0xBB:
		return "="
	case 0xDB:
		return "["
	case 0xDD:
		return "]"
	case 0xDC:
		return "\\"
	case 0xBA:
		return ";"
	case 0xDE:
		return "'"
	case 0xBC:
		return ","
	case 0xBE:
		return "."
	case 0xBF:
		return "/"
	}
	return ""
}

func canonicalCombo(ctrl, alt, shift bool, keyName string) string {
	k := strings.ToUpper(strings.TrimSpace(keyName))
	if k == "" {
		return ""
	}
	var parts []string
	if ctrl {
		parts = append(parts, "CTRL")
	}
	if alt {
		parts = append(parts, "ALT")
	}
	if shift {
		parts = append(parts, "SHIFT")
	}
	parts = append(parts, k)
	return strings.Join(parts, "+")
}

func parseAccelCanonical(acc string) string {
	acc = strings.TrimSpace(acc)
	if acc == "" {
		return ""
	}
	var ctrl, alt, shift bool
	keyPart := ""
	for _, raw := range strings.Split(acc, "+") {
		p := strings.TrimSpace(raw)
		up := strings.ToUpper(p)
		switch up {
		case "CTRL", "CONTROL", "COMMANDORCONTROL", "CMDORCTRL", "CMD", "SUPER", "META":
			ctrl = true
		case "ALT", "OPTION":
			alt = true
		case "SHIFT":
			shift = true
		default:
			keyPart = up
		}
	}
	return canonicalCombo(ctrl, alt, shift, keyPart)
}

func updateHotkeysJSON(raw string) {
	m := map[string]string{}
	if err := json.Unmarshal([]byte(raw), &m); err != nil {
		return
	}
	next := map[string]string{}
	for action, acc := range m {
		c := parseAccelCanonical(acc)
		if c != "" {
			next[c] = action
		}
	}
	hotkeyMu.Lock()
	hotkeyMap = next
	hotkeyMu.Unlock()
}

// Install 100% transparent blank.cur onto system arrow/hand/ibeam so the crisp 256px GPU HD
// Jiaxintang cursor renders smoothly on the overlay with ZERO pixelation!
func applyCursors(dir string) {
	curMu.Lock()
	defer curMu.Unlock()

	full := filepath.Join(dir, "blank.cur")
	p, err := syscall.UTF16PtrFromString(full)
	if err != nil {
		return
	}
	setBlank := func(ocr uintptr) {
		h, _, _ := procLoadImageW.Call(0, uintptr(unsafe.Pointer(p)), IMAGE_CURSOR, 0, 0, LR_LOADFROMFILE)
		if h != 0 {
			procSetSystemCursor.Call(h, ocr)
		}
	}
	setBlank(OCR_NORMAL)
	setBlank(OCR_HAND)
	setBlank(OCR_IBEAM)
	customCurOn.Store(true)
}

func restoreCursors() {
	curMu.Lock()
	defer curMu.Unlock()
	if customCurOn.Swap(false) {
		procSystemParametersInfoW.Call(SPI_SETCURSORS, 0, 0, 0)
		curHandHandle.Store(0)
		curBeamHandle.Store(0)
	}
}

func procNameFromHwnd(hwnd uintptr) string {
	if hwnd == 0 {
		return ""
	}
	var pid uint32
	procGetWindowThreadProcId.Call(hwnd, uintptr(unsafe.Pointer(&pid)))
	if pid == 0 {
		return ""
	}
	hp, _, _ := procOpenProcess.Call(PROCESS_QUERY_LIMITED_INFORMATION, 0, uintptr(pid))
	if hp == 0 {
		return ""
	}
	defer procCloseHandle.Call(hp)
	buf := make([]uint16, 260)
	sz := uint32(len(buf))
	r, _, _ := procQueryFullProcImgNameW.Call(hp, 0, uintptr(unsafe.Pointer(&buf[0])), uintptr(unsafe.Pointer(&sz)))
	if r == 0 || sz == 0 {
		return ""
	}
	full := syscall.UTF16ToString(buf[:sz])
	return filepath.Base(full)
}

func isWindowFullscreen(hwnd uintptr, appName string) bool {
	if hwnd == 0 {
		return false
	}
	low := strings.ToLower(appName)
	if low == "" || low == "explorer.exe" || low == "shellexperiencehost.exe" || low == "searchhost.exe" || low == "electron.exe" {
		return false
	}
	var wr RECT
	r, _, _ := procGetWindowRect.Call(hwnd, uintptr(unsafe.Pointer(&wr)))
	if r == 0 {
		return false
	}
	mon, _, _ := procMonitorFromWindow.Call(hwnd, MONITOR_DEFAULTTONEAREST)
	if mon == 0 {
		return false
	}
	var mi MONITORINFO
	mi.CbSize = uint32(unsafe.Sizeof(mi))
	r2, _, _ := procGetMonitorInfoW.Call(mon, uintptr(unsafe.Pointer(&mi)))
	if r2 == 0 {
		return false
	}
	return wr.Left <= mi.RcMonitor.Left && wr.Top <= mi.RcMonitor.Top && wr.Right >= mi.RcMonitor.Right && wr.Bottom >= mi.RcMonitor.Bottom
}

func listVisibleApps() []string {
	seen := map[string]bool{}
	cb := syscall.NewCallback(func(hwnd uintptr, lparam uintptr) uintptr {
		vis, _, _ := procIsWindowVisible.Call(hwnd)
		if vis != 0 {
			name := procNameFromHwnd(hwnd)
			low := strings.ToLower(name)
			if name != "" && low != "electron.exe" && low != "diana_hook.exe" && low != "textinputhost.exe" && low != "applicationframehost.exe" {
				seen[name] = true
			}
		}
		return 1
	})
	procEnumWindows.Call(cb, 0)
	out := make([]string, 0, len(seen))
	for k := range seen {
		out = append(out, k)
	}
	sort.Strings(out)
	return out
}

func startVolumePoller() {
	go func() {
		procCoInitializeEx.Call(0, COINIT_MULTITHREADED)
		var enumPtr unsafe.Pointer
		hr, _, _ := procCoCreateInstance.Call(
			uintptr(unsafe.Pointer(&CLSID_MMDeviceEnumerator)),
			0,
			CLSCTX_ALL,
			uintptr(unsafe.Pointer(&IID_IMMDeviceEnumerator)),
			uintptr(unsafe.Pointer(&enumPtr)),
		)
		if hr != 0 || enumPtr == nil {
			return
		}
		var devPtr unsafe.Pointer
		hr, _, _ = syscall.SyscallN(vtblProc(enumPtr, 4), uintptr(enumPtr), 0, 0, uintptr(unsafe.Pointer(&devPtr)))
		if hr != 0 || devPtr == nil {
			return
		}
		var volPtr unsafe.Pointer
		hr, _, _ = syscall.SyscallN(vtblProc(devPtr, 3), uintptr(devPtr), uintptr(unsafe.Pointer(&IID_IAudioEndpointVolume)), CLSCTX_ALL, 0, uintptr(unsafe.Pointer(&volPtr)))
		if hr != 0 || volPtr == nil {
			return
		}

		lastVol := float32(-1)
		lastMute := int32(-1)
		first := true
		ticker := time.NewTicker(250 * time.Millisecond)
		defer ticker.Stop()
		for range ticker.C {
			var scalar float32
			var mute int32
			hr1, _, _ := syscall.SyscallN(vtblProc(volPtr, 9), uintptr(volPtr), uintptr(unsafe.Pointer(&scalar)))
			hr2, _, _ := syscall.SyscallN(vtblProc(volPtr, 15), uintptr(volPtr), uintptr(unsafe.Pointer(&mute)))
			if hr1 != 0 || hr2 != 0 {
				continue
			}
			if first {
				lastVol = scalar
				lastMute = mute
				first = false
				continue
			}
			if math.Abs(float64(scalar-lastVol)) > 0.008 || mute != lastMute {
				lastVol = scalar
				lastMute = mute
				emit(fmt.Sprintf(`{"t":"vol","v":%.3f,"m":%t}`, scalar, mute != 0))
			}
		}
	}()
}

func mouseProc(nCode int32, wParam uintptr, lParam uintptr) uintptr {
	if nCode >= 0 {
		info := (*MSLLHOOKSTRUCT)(unsafe.Pointer(lParam))
		x, y := info.Pt.X, info.Pt.Y

		stateMu.Lock()
		switch wParam {
		case WM_MOUSEMOVE:
			if lDown && !dragging {
				dx := x - lDownX
				dy := y - lDownY
				if dx*dx+dy*dy >= 64 {
					dragging = true
					emit(fmt.Sprintf(`{"t":"drag","v":true,"x":%d,"y":%d}`, x, y))
				}
			}
		case WM_LBUTTONDOWN:
			lDown = true
			lDownX, lDownY = x, y
			dragging = false
			raiseOverlayBurst()
		case WM_LBUTTONUP:
			wasDrag := dragging
			lDown = false
			dragging = false
			if wasDrag {
				emit(fmt.Sprintf(`{"t":"drag","v":false,"x":%d,"y":%d}`, x, y))
			} else {
				emit(fmt.Sprintf(`{"t":"click","btn":"left","x":%d,"y":%d}`, x, y))
			}
			raiseOverlayBurst()
		case WM_RBUTTONDOWN:
			emit(fmt.Sprintf(`{"t":"click","btn":"right","x":%d,"y":%d}`, x, y))
			raiseOverlayBurst()
		case WM_MBUTTONDOWN:
			emit(fmt.Sprintf(`{"t":"click","btn":"middle","x":%d,"y":%d}`, x, y))
		case WM_MOUSEWHEEL:
			delta := int16(info.MouseData >> 16)
			emit(fmt.Sprintf(`{"t":"wheel","d":%d,"x":%d,"y":%d}`, delta, x, y))
		}
		stateMu.Unlock()
	}
	ret, _, _ := procCallNextHookEx.Call(mouseHook, uintptr(nCode), wParam, lParam)
	return ret
}

func kbProc(nCode int32, wParam uintptr, lParam uintptr) uintptr {
	if nCode >= 0 {
		info := (*KBDLLHOOKSTRUCT)(unsafe.Pointer(lParam))
		vk := info.VkCode

		if wParam == WM_KEYUP || wParam == WM_SYSKEYUP {
			if vk < 256 {
				vkPressed[vk] = false
			}
			ret, _, _ := procCallNextHookEx.Call(kbHook, uintptr(nCode), wParam, lParam)
			return ret
		}

		if wParam == WM_KEYDOWN || wParam == WM_SYSKEYDOWN {
			if isModifierVk(vk) {
				ret, _, _ := procCallNextHookEx.Call(kbHook, uintptr(nCode), wParam, lParam)
				return ret
			}

			isRepeat := false
			if vk < 256 {
				isRepeat = vkPressed[vk]
				vkPressed[vk] = true
			}

			ctrl := getAsyncDown(0x11) || getAsyncDown(0xA2) || getAsyncDown(0xA3)
			alt := (info.Flags&0x20 != 0) || getAsyncDown(0x12) || getAsyncDown(0xA4) || getAsyncDown(0xA5)
			shift := getAsyncDown(0x10) || getAsyncDown(0xA0) || getAsyncDown(0xA1)
			keyName := vkToKeyName(vk)

			// Low-level keybind recording: captures even OS/game-occupied hotkeys (e.g. F9) before RegisterHotKey!
			if recordKeyMode.Load() {
				if !isRepeat && keyName != "" {
					bKey, _ := json.Marshal(keyName)
					emit(fmt.Sprintf(`{"t":"key_rec","key":%s,"ctrl":%t,"alt":%t,"shift":%t}`, string(bKey), ctrl, alt, shift))
				}
				return 1
			}

			matchedAction := ""
			if !isRepeat && keyName != "" {
				combo := canonicalCombo(ctrl, alt, shift, keyName)
				hotkeyMu.RLock()
				matchedAction = hotkeyMap[combo]
				hotkeyMu.RUnlock()
				if matchedAction != "" {
					bAct, _ := json.Marshal(matchedAction)
					emit(fmt.Sprintf(`{"t":"hotkey","action":%s}`, string(bAct)))
				}
			}

			if matchedAction == "" && !isNonTypingVk(vk) {
				now := time.Now().UnixMilli()
				if now-lastTypingMs.Load() > 140 {
					lastTypingMs.Store(now)
					emit(`{"t":"typing"}`)
				}
			}
		}
	}
	ret, _, _ := procCallNextHookEx.Call(kbHook, uintptr(nCode), wParam, lParam)
	return ret
}

func watchParentExit() {
	for i := 1; i < len(os.Args)-1; i++ {
		if os.Args[i] == "--parent-pid" {
			pid, err := strconv.Atoi(os.Args[i+1])
			if err == nil && pid > 0 {
				go func(ppid uint32) {
					hp, _, _ := procOpenProcess.Call(SYNCHRONIZE, 0, uintptr(ppid))
					if hp == 0 {
						return
					}
					defer procCloseHandle.Call(hp)
					procWaitForSingleObject.Call(hp, INFINITE)
					// Parent A Cursor.exe died (normal exit, crash, or Task Manager kill)!
					// Immediately restore native Windows cursors and exit cleanly!
					restoreCursors()
					procPostQuitMessage.Call(0)
					os.Exit(0)
				}(uint32(pid))
			}
			break
		}
	}
}

func main() {
	defer restoreCursors()
	watchParentExit()

	go func() {
		sc := bufio.NewScanner(os.Stdin)
		for sc.Scan() {
			line := strings.TrimSpace(sc.Text())
			if line == "QUIT" {
				restoreCursors()
				procPostQuitMessage.Call(0)
				os.Exit(0)
			} else if strings.HasPrefix(line, "CLIP ") {
				parts := strings.Fields(line[5:])
				if len(parts) == 6 {
					v, err0 := strconv.ParseUint(parts[0], 10, 64)
					x, err1 := strconv.Atoi(parts[1])
					y, err2 := strconv.Atoi(parts[2])
					w, err3 := strconv.Atoi(parts[3])
					ht, err4 := strconv.Atoi(parts[4])
					tc, err5 := strconv.Atoi(parts[5])
					if err0 == nil && err1 == nil && err2 == nil && err3 == nil && err4 == nil && err5 == nil {
						overlayHwnd.Store(uintptr(v))
						clipAndRaiseOverlay(uintptr(v), int32(x), int32(y), int32(w), int32(ht), int32(tc))
					}
				}
			} else if strings.HasPrefix(line, "CURSOR_ON ") {
				applyCursors(strings.TrimSpace(line[10:]))
			} else if line == "CURSOR_OFF" {
				restoreCursors()
			} else if line == "LIST_APPS" {
				apps := listVisibleApps()
				b, _ := json.Marshal(apps)
				emit(fmt.Sprintf(`{"t":"apps","list":%s}`, string(b)))
			} else if strings.HasPrefix(line, "HOTKEYS ") {
				updateHotkeysJSON(strings.TrimSpace(line[8:]))
			} else if line == "RECORD_KEY_ON" {
				seq := recordKeySeq.Add(1)
				recordKeyMode.Store(true)
				go func(mySeq int64) {
					time.Sleep(15 * time.Second)
					if recordKeySeq.Load() == mySeq {
						recordKeyMode.Store(false)
					}
				}(seq)
			} else if line == "RECORD_KEY_OFF" {
				recordKeySeq.Add(1)
				recordKeyMode.Store(false)
			}
		}
		restoreCursors()
		procPostQuitMessage.Call(0)
		os.Exit(0)
	}()

	// Lightweight Z-order fallback watchdog (SetWinEventHook + click bursts handle instant promotion)
	go func() {
		ticker := time.NewTicker(400 * time.Millisecond)
		defer ticker.Stop()
		for range ticker.C {
			ensureOverlayTopmost(false)
		}
	}()

	go func() {
		lastApp := ""
		lastFs := false
		lastFg := uintptr(0)
		ticker := time.NewTicker(350 * time.Millisecond)
		defer ticker.Stop()
		for range ticker.C {
			fg, _, _ := procGetForegroundWindow.Call()
			if fg != lastFg {
				lastFg = fg
				raisePopupOverlay()
			}
			app := procNameFromHwnd(fg)
			fs := isWindowFullscreen(fg, app)
			if app != lastApp || fs != lastFs {
				lastApp = app
				lastFs = fs
				b, _ := json.Marshal(app)
				emit(fmt.Sprintf(`{"t":"fg","app":%s,"fs":%t}`, string(b), fs))
			}
		}
	}()

	startVolumePoller()

	hHandStd, _, _ := procLoadCursorW.Call(0, uintptr(IDC_HAND))
	hBeamStd, _, _ := procLoadCursorW.Call(0, uintptr(IDC_IBEAM))

	go func() {
		var pt POINT
		var ci CURSORINFO
		lastX, lastY := int32(-99999), int32(-99999)
		lastShape := "arrow"

		ticker := time.NewTicker(16 * time.Millisecond)
		defer ticker.Stop()
		tickCount := 0

		for range ticker.C {
			tickCount++
			procGetCursorPos.Call(uintptr(unsafe.Pointer(&pt)))
			moved := pt.X != lastX || pt.Y != lastY
			if moved {
				lastX, lastY = pt.X, pt.Y
				emit(fmt.Sprintf(`{"t":"move","x":%d,"y":%d}`, pt.X, pt.Y))
			}
			// Check cursor shape every tick when moving, every ~64ms when idle
			if moved || (tickCount%4 == 0) {
				ci.CbSize = uint32(unsafe.Sizeof(ci))
				shape := "arrow"
				r, _, _ := procGetCursorInfo.Call(uintptr(unsafe.Pointer(&ci)))
				if r != 0 {
					hc := ci.HCursor
					if hc == hHandStd {
						shape = "hand"
					} else if hc == hBeamStd {
						shape = "ibeam"
					}
				}
				if shape != lastShape {
					lastShape = shape
					emit(fmt.Sprintf(`{"t":"small","v":%t,"shape":"%s"}`, shape != "arrow", shape))
				}
			}
		}
	}()

	cbMouse := syscall.NewCallback(mouseProc)
	mh, _, err := procSetWindowsHookExW.Call(uintptr(WH_MOUSE_LL), cbMouse, 0, 0)
	if mh == 0 {
		fmt.Fprintf(os.Stderr, "WH_MOUSE_LL failed: %v\n", err)
		os.Exit(1)
	}
	mouseHook = mh
	defer procUnhookWindowsHookEx.Call(mh)

	cbKb := syscall.NewCallback(kbProc)
	kh, _, _ := procSetWindowsHookExW.Call(uintptr(WH_KEYBOARD_LL), cbKb, 0, 0)
	if kh != 0 {
		kbHook = kh
		defer procUnhookWindowsHookEx.Call(kh)
	}

	cbWinEv := syscall.NewCallback(winEventProc)
	weh, _, _ := procSetWinEventHook.Call(
		uintptr(EVENT_SYSTEM_MIN),
		uintptr(EVENT_SYSTEM_MAX),
		0,
		cbWinEv,
		0,
		0,
		uintptr(WINEVENT_OUTOFCONTEXT),
	)
	if weh != 0 {
		defer procUnhookWinEvent.Call(weh)
	}

	emit(`{"t":"ready"}`)

	var msg MSG
	for {
		ret, _, _ := procGetMessageW.Call(uintptr(unsafe.Pointer(&msg)), 0, 0, 0)
		if int32(ret) <= 0 {
			break
		}
	}
}
