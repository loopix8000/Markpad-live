<div align="center">
  <img src="src-tauri/icons/128x128.png" width="96" alt="" />
  <h1>Markpad Live</h1>
  <p><b>带所见即所得 Markdown 编辑器的 Markpad。</b></p>
  <p>直接在渲染后的文档中输入，保存为纯 Markdown。</p>
  <a href="https://github.com/sftwrdotdev/Markpad/blob/HEAD/README.zh-CN.md">Markpad 中文说明</a> · <a href="README.md">English</a> · <a href="README.ko.md">한국어</a>
</div>

<br />

![在实时编辑器中输入 Markdown：标题、粗体、斜体、行内代码、任务列表和引用在输入时即显示为格式](pics/live/live-typing.gif)

Markpad Live 是 [Markpad](https://github.com/sftwrdotdev/Markpad) 的分支，用基于 [Milkdown](https://milkdown.dev) 的实时编辑器取代了 Monaco 源码编辑器。阅读视图、标签页与窗口、会话恢复、目录、Zen 模式、主题、字体、导出和打印与 Markpad 相同，请参阅 **[Markpad 中文说明](https://github.com/sftwrdotdev/Markpad/blob/HEAD/README.zh-CN.md)**。本页只介绍编辑器。

## 在渲染后的文档中编辑

输入 Markdown 语法后，段落会立即显示为对应格式：`#` 开始标题，`**文本**` 变为粗体，`- [ ]` 开始任务，`>` 开始引用，` ``` ` 后按 <kbd>Enter</kbd> 开始代码块。点击复选框即可勾选任务。保存时写回 Markdown，未改动的段落保持原有写法。

## 工具栏与快捷键

![通过工具栏应用标题 1、粗体和任务列表，然后用表格尺寸选择器插入三列两行的表格并填写单元格](pics/live/toolbar.gif)

选中文字后点击格式工具栏按钮或按对应快捷键。将鼠标悬停在按钮上可查看快捷键。在表格中按 <kbd>Tab</kbd> 移到下一个单元格，按 <kbd>Ctrl</kbd>+<kbd>Enter</kbd> 在下方添加一行。快捷键列表见 [README](README.md#format-with-the-toolbar-or-the-keyboard)。

## 实时编辑、源码编辑与分栏视图

![同一文档显示在分栏视图的两侧：在左侧实时编辑器添加任务，再在右侧 Markdown 源码中修改表格单元格并勾选任务，两侧同步更新](pics/live/split-view.gif)

右上角的两个按钮分别是实时编辑和源码编辑，<kbd>Ctrl</kbd>+<kbd>E</kbd> 在两者之间切换。实时编辑和源码编辑默认以适合阅读的宽度显示文档，点击标题栏的“全宽”按钮可铺满窗口。

分栏视图像 Notepad++ 一样并排显示两个文档，两侧各有自己的标签页。<kbd>Ctrl</kbd>+<kbd>\\</kbd> 把当前文档显示在两侧并打开分栏，再按一次关闭。把标签页拖出标签栏，放到文档的另一半或另一侧的标签之间，即可移到那一侧，按住 <kbd>Ctrl</kbd> 松开则同时显示在两侧；右键点击标签页也可选择“移动到右侧窗格”或“在右侧窗格中同时打开”。显示在两侧的仍是同一个文档，任一侧的修改都会同步到另一侧；滚动位置以及实时编辑或源码编辑的选择则各侧独立。标题栏、大纲和保存等快捷键作用于最后点击的一侧。右侧没有标签页时，分栏自动关闭。

## 以 Markdown 原文保留的块

![front matter、数学公式、标注块和 Mermaid 图表以可编辑的 Markdown 原文显示，右键菜单中显示“Edit block as Markdown”](pics/live/markdown-blocks.png)

表格、任务列表、删除线和脚注有对应的可视化编辑块。YAML front matter、数学公式、标注块、Wiki 链接、引用定义以及无法显示的 HTML 以 Markdown 原文保留，可直接修改。要输入会被编辑器自动转换的语法，可右键点击段落并选择 **Edit block as Markdown**。

## 注意事项

- 编辑带格式的段落时，编辑器写回的 Markdown 写法可能改变，例如列表标记 `-` 会变为 `*`。
- 不提供 Monaco 编辑器的 Vim 模式、缩略图和代码补全。

构建步骤见 [README](README.md#build-from-source)。原项目的 BSD 3-Clause 许可证和版权声明保存在 [LICENSE](LICENSE)。
