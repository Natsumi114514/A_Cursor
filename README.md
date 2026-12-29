<div align="center">

![A Cursor](./docs/cover.png)

# A Cursor

**嘉然 2D / 3D 桌面交互光标伴侣 & 嘉心糖高清指针**

[![Platform](https://img.shields.io/badge/Platform-Windows%2010%20%2F%2011-0078D4?style=flat-square)](#)
[![Release](https://img.shields.io/badge/Download-v1.0.0%20%E5%8D%95%E6%96%87%E4%BB%B6%E4%BE%BF%E6%90%BA%E7%89%88-e65c85?style=flat-square)](https://github.com/Natsumi114514/A_Cursor/releases/tag/v1.0.0)
[![Electron](https://img.shields.io/badge/Electron-35-47848F?style=flat-square)](#)
[![Go](https://img.shields.io/badge/Win32%20Hook-Go-00ADD8?style=flat-square)](#)

</div>

## 快速下载使用

前往 [**Releases v1.0.0**](https://github.com/Natsumi114514/A_Cursor/releases/tag/v1.0.0) 直接下载单文件便携版 [**A_Cursor.exe**](https://github.com/Natsumi114514/A_Cursor/releases/download/v1.0.0/A_Cursor.exe)，双击即可运行（无需安装运行库）。

## 简介

**A Cursor** 是一款运行在 Windows 桌面的轻量级交互光标伴侣，内置 **嘉然 3D / 2D 双形态** 与 **256px 嘉心糖高清抗锯齿指针**，并支持自由导入自定义模型与光标。

### 核心特性

- **256px 嘉心糖高清指针**：GPU 合成渲染常规箭头、悬停手型、文本输入三套指针，告别 Windows 原生 32px 像素锯齿，支持导入自定义 `.png / .webp / .cur / .ico` 或拼装三件套。
- **2D / 3D 双形态秒切**：
  - **2D 嘉然**：全套八向跟随、八向呼吸待机、敲充气锤 / 拍平底锅 / 原地蹦、八向滚草莓甜甜圈、八向端碗干饭、轻摇冒爱心、猛摇圈圈眼。
  - **3D 嘉然**：独立 WebGL2 实时骨骼渲染，全角度柔光一致，包含左键 `1000 ton` 充气锤、右键 `A-SOUL` 平底锅、中键原地蹦、左键拖动推草莓甜甜圈、滚轮端碗干饭（勺子刚性跟手）、轻摇害羞冒爱心、猛摇 1080° 转晕倒地。
- **睡衣休眠 & 惊醒**：闲置一段时间后自动闪光换上睡衣趴睡，移动鼠标立刻惊醒跳起并换回常服。
- **音量联动名言**：调节系统音量时随机弹出嘉然经典语录气泡并播放清脆提示音。
- **无边框极简控制中心**：实时动作展示舞台、可视化模型与光标库（支持拖拽导入 3D 角色包、2D 动作序列文件夹 / `.zip`、透明单图）、无冲突底层全局快捷键（默认 `F9` 显隐、`F7` 游戏暂停模式、`F8` 切换指针、`Ctrl+Alt+D` 打开控制中心）。
- **低功耗 & 崩溃保护**：待机自动降帧休眠，全屏游戏自动暂停让路；Go 底层钩子进程监听主进程存活状态，即使意外崩溃或强杀也能在毫秒级自动还原系统原生光标。

---

## 目录结构

```text
├── main.js          # Electron 主进程（托盘、窗口管理、模型/光标导入、物理跟随与摇晃检测）
├── preload.js       # 渲染进程 IPC 桥接
├── renderer/
│   ├── overlay.html      # 透明全屏置顶层（WebGL2 + 2D Canvas + 高清指针）
│   ├── settings.html     # 无边框极简控制中心
│   ├── pet_engine.js     # 动作状态机与动态帧率调度
│   ├── webgl_renderer.js # 独立 WebGL2 3D 骨骼渲染器
│   ├── fx_overlay.js     # 2D 精灵、粒子特效与气泡渲染
│   └── math3d.js         # 3D 矩阵与骨骼插值数学库
├── hook/            # Go 编写的 Win32 底层鼠键/窗口/置顶/光标守护进程
├── bin/             # 预编译的 diana_hook.exe
└── assets/          # 内置嘉然 3D/2D 资源、睡衣精灵、嘉心糖高清指针与应用图标
```

---

## 本地开发与打包

### 环境要求
- Windows 10 / 11 (x64)
- Node.js 18+
- （可选）Go 1.21+（仅在修改 `hook/main.go` 重新编译钩子时需要）

### 运行
```bash
npm install
npm start
```

### 重新编译 Win32 底层钩子（可选）
```bash
npm run build:hook
```

### 打包单文件便携版 `.exe`
```bash
npm run build:exe
```
构建产物将输出至 `../dist_release/A Cursor.exe`。
