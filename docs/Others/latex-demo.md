# LaTeX 公式示例

本页用于验证 `plugins/math-latex.js` 的渲染效果，也可以直接当作写作参考。公式用 KaTeX 渲染，语法是 LaTeX 的一个子集（常用数学语法基本齐全，少数宏包命令不支持，见页面末尾）。

## 一、行内公式

用单个 `$` 包裹，公式会跟随正文排版：

空气质量单项指数为 $I_i = \frac{C_i}{S_i} \times 100$，其中 $C_i$ 为实测浓度，$S_i$ 为对应标准限值。当 $I_i \le 100$ 时判定为达标。

常见写法：$PM_{2.5}$、$SO_2$、$NO_x$、$a_{i,j}^{2}$、$\Delta t$、$\alpha,\ \beta,\ \gamma$、$10^{-6}$、$95\%$ 置信区间。

> 注意：公式里的下划线、星号、花括号都**不需要**转义，插件会先把公式整体摘出来再交给 KaTeX，不会经过 Markdown 的强调解析。

## 二、独立公式

用 `$$` 包裹，独占一行并居中；超长公式会自动横向滚动，不会撑破正文：

$$
\frac{\partial C}{\partial t}
= D\frac{\partial^{2} C}{\partial x^{2}}
- u\frac{\partial C}{\partial x}
+ S(x,t)
$$

高斯烟羽模型的地面浓度：

$$
C(x,y,0) = \frac{Q}{2\pi u \sigma_y \sigma_z}
\exp\left(-\frac{y^2}{2\sigma_y^2}\right)
\exp\left(-\frac{H^2}{2\sigma_z^2}\right)
$$

## 三、多行对齐

$$
\begin{aligned}
E &= mc^2 \\
\eta &= \frac{W_{\text{有效}}}{W_{\text{输入}}} \times 100\% \\
R &= \sum_{i=1}^{n} w_i x_i, \quad \sum_{i=1}^{n} w_i = 1
\end{aligned}
$$

## 四、分段函数

$$
f(x) =
\begin{cases}
1, & x \le L_1 \\
\dfrac{L_2 - x}{L_2 - L_1}, & L_1 < x < L_2 \\
0, & x \ge L_2
\end{cases}
$$

## 五、矩阵与行列式

$$
\boldsymbol{A} =
\begin{pmatrix}
a_{11} & a_{12} & \cdots & a_{1n} \\
a_{21} & a_{22} & \cdots & a_{2n} \\
\vdots & \vdots & \ddots & \vdots \\
a_{m1} & a_{m2} & \cdots & a_{mn}
\end{pmatrix},
\qquad
\det(\boldsymbol{A}) = \sum_{\sigma \in S_n} \operatorname{sgn}(\sigma) \prod_{i=1}^{n} a_{i,\sigma(i)}
$$

## 六、直接写环境（不加 `$$`）

以 `\begin{...}` 开头、`\end{...}` 结尾的常见环境会被自动识别为独立公式。`equation` / `align` 会按出现顺序自动编号，`\notag` 可跳过某行，`\tag{7}` 可自定义编号：

\begin{equation}
Q = \int_{0}^{T} q(t)\,\mathrm{d}t
\end{equation}

\begin{align}
c_1 &= \frac{m_1}{V} \\
c_2 &= k\,c_1 + b
\end{align}

## 七、长公式（横向滚动）

$$
\begin{aligned}
\mathrm{PM}_{2.5,\ \text{年均}} = {} & \frac{1}{n}\sum_{i=1}^{n}\left[\frac{1}{m_i}\sum_{j=1}^{m_i} C_{ij}\right]
+ \frac{\sigma_{\text{采样}}}{\sqrt{n}}\cdot t_{0.95,\,n-1}
+ \frac{\sigma_{\text{分析}}}{\sqrt{m}}\cdot t_{0.95,\,m-1} \\
& + \Delta_{\text{空白}} + \Delta_{\text{校准}} + \Delta_{\text{温度}} + \Delta_{\text{湿度}} + \Delta_{\text{气压}}
\end{aligned}
$$

## 八、表格中的公式

| 指标 | 计算公式 | 限值 |
| --- | --- | --- |
| 去除率 | $\eta = \dfrac{C_{\text{进}} - C_{\text{出}}}{C_{\text{进}}} \times 100\%$ | $\ge 90\%$ |
| 超标倍数 | $K = \dfrac{C_{\text{实测}}}{C_{\text{标准}}} - 1$ | $K \le 0$ |
| 等效声级 | $L_{eq} = 10\lg\left(\dfrac{1}{T}\int_0^T 10^{0.1L}\,dt\right)$ | $\le 55\ \mathrm{dB(A)}$ |

## 九、标签页中的公式

<!-- tabs:start -->

#### **水环境**

污染物综合衰减系数：

$$
k = \frac{1}{t}\ln\frac{C_0}{C_t}
$$

#### **大气环境**

扩散参数按稳定度分级取值：

$$
\sigma_y = a x^{b}, \qquad \sigma_z = c x^{d}
$$

#### **土壤环境**

$$
I_{i} = \sqrt{\frac{\left(C_i - \bar{C}\right)^2}{n-1}}
$$

<!-- tabs:end -->

## 十、代码块里的 `$` 不会被解析

下面的公式源码会原样显示：

```markdown
行内：$E = mc^2$
独立：
$$
\int_{0}^{\infty} e^{-x^2}\,\mathrm{d}x = \frac{\sqrt{\pi}}{2}
$$
```

行内代码里的 `$x^2$` 同样保持原样。

## 十一、金额与美元符号

默认 `$` 后紧跟空白或数字、且找不到合法的结束符时，不会当作公式：设备单价 $1200 元，年运维费 $300 元。

必要时也可以转义：单价 \$1200 元，写作 `\$1200`。

## 十二、提示块中的公式

> [!NOTE|label:计算说明]
> 采用单项指数法：$I_i = \dfrac{C_i}{S_i}\times 100$。
> 当 $I_i > 100$ 时，进一步计算超标倍数 $K = \dfrac{C_i}{S_i} - 1$。

## 十三、化学式（需开启 mhchem）

`mhchem` 默认关闭。在 `index.html` 中把 `math.mhchem` 设为 `true` 后，即可写：

```latex
$\ce{SO4^2-}$、$\ce{PM_{2.5}}$、$\ce{CaCO3 ->[高温] CaO + CO2 ^}$
```

> 注意：mhchem 里句点 `.` 默认渲染为乘号点 `·`（等价 `\cdot`），所以 `\ce{PM2.5}` 会显示成「PM₂·5」。要得到小数点需写成 `\ce{PM_{2.5}}`（2.5 整体下标）或 `\ce{PM2{.}5}`。

## 十四、不支持或需注意的写法

- 不支持 `\label` / `\ref` / `\eqref` 交叉引用：公式可以自动编号（`equation` / `align`）或用 `\tag{1}` 指定编号，但正文引用需要手写「式 (1)」。
- 不支持 `siunitx` 的 `\SI{}`；单位直接写 `\ \mathrm{mg/m^3}` 或用 `\text{}`。
- 不支持 TikZ、picture 等绘图环境。
- 公式不要跨行书写行内 `$...$`（KaTeX 与 Markdown 都不便于处理），需要换行请用 `$$` 或 `aligned`。
- 标题里尽量别放公式：`#` 标题的锚点由渲染前的文本生成，公式会退化成可读文本（如 `R2`），目录与分享链接可能不够美观。
