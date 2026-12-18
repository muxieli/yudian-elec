# 渝电预算工作室电气一二次元件三维教学系统

用 **Python(Flask) 做服务端 + three.js 做三维模型** 构建的电气元件交互式教学平台，
面向电气工程、供配电技术、电工基础等课程的"一次设备 / 二次设备"认知与倒闸操作实训。

> **在线访问（直接打开网页，无需装环境）：**
> https://muxieli.github.io/yudian-elec/
>
> 这是用本仓库源码导出的纯静态版（`tools/make_static.py`），托管在 GitHub Pages；
> 数据与页面都在浏览器本地跑，只能查看，增删改元件仍需本地运行 `python server.py`。
>
> 说明：Gitee 官方已下线 Gitee Pages，Gitee 仓库本身只能看代码、无法直接跑成网页，
> 所以网页挂在同一份源码的 GitHub Pages 上。

> **联系：牟工　QQ 444030973　邮箱 444030973@qq.com**

## 功能模块

| 模块 | 说明 |
| --- | --- |
| **高压 / 低压 / 二次三分** | 元件库与系统图按电压等级彻底分开：**高压 10kV 系统**（8 个）、**低压 0.4kV 系统**（11 个）、**二次回路与自动化**（15 个），卡片带电压等级标签，列表按组吸顶分组 |
| **三维元件** | 34 个可交互三维模型，按真实产品尺寸比例建模，程序化表面纹理 + 影棚布光，支持分/合闸、投退、熔断、脱扣、过零投切、旁路等状态动画 |
| **结构剖视** | 悬停结构条目或直接点击模型部件，其余部件自动虚化，形成"剖视高亮"效果 |
| **一次系统图** | 高压（10kV，11 节点）与低压（0.4kV，31 节点）两张可切换的可点击系统图，点击任一元件即跳转到对应三维模型 |
| **倒闸操作** | 3 组操作任务的顺序判断实训，严格对照《电业安全工作规程》给出台步解析 |
| **知识自测** | 41 题题库随机抽 10 题，含逐题解析与错题回溯到三维模型 |
| **标准规范** | 每个元件附 4 条左右的现行国标/行标（共 114 条），作为选型、设计与试验的依据 |

## 元件清单（34 个）

**高压 10kV 系统（8）**
电力变压器、高压真空断路器、隔离开关、电流互感器（含 AKH-0.66 系列型式）、
电压互感器、金属氧化物避雷器、母线（汇流排）、高压开关柜（KYN28A-12 类）

**低压 0.4kV 系统（11）**
万能式断路器（ACB / CW3 类）、塑壳断路器（MCCB / ComPacT NSX 类）、
微型断路器（MCB / Acti9 iC65 类）、双电源自动转换开关（ATS / CAP3 类）、
浪涌保护器（SPD / OVR 类）、交流接触器与热过载继电器（TeSys 类）、
并联电力电容器、串联电抗器、**复合开关**、**变频器**、**软起动器**

**二次回路与自动化（15）**

| 保护与控制 | 测量、监测与通信 |
| --- | --- |
| 电磁式中间继电器 | 指针式仪表 |
| 时间继电器 | 网络电力仪表（APM / ACR 类） |
| 控制按钮 | 导轨式多回路电力仪表（ADW 类） |
| 指示灯（信号灯） | 智能通信网关（ANet 类） |
| 熔断器 | 无线测温传感器（ATE 类） |
| 端子排 | 电气火灾监控探测器（ARCM 类） |
| 微机保护测控装置（AM5SE 类） | 剩余电流动作继电器（RCD） |
| — | 智能电动机保护器 |

> 括号中的型号为本系统编写知识条目时参照的主流产品系列，仅用于说明产品形态与参数区间。

## 快速开始

```bash
# 1. 安装依赖
pip install -r requirements.txt

# 2. 启动服务
python server.py

# 3. 浏览器访问
#    http://127.0.0.1:5000
```

> three.js 已本地化到 `static/vendor/three/`，**完全离线可用**，无需联网加载 CDN。

## 项目结构

```
元件/
├── server.py                 # Flask 服务端：页面渲染 + REST API
├── requirements.txt
├── data/
│   ├── components.json       # 元件知识库（原理/结构/参数/注意事项/图形符号 SVG）+ 两张系统图
│   ├── quiz.json             # 自测题库
│   └── operations.json       # 倒闸操作实训任务
├── templates/
│   └── index.html            # 单页应用模板
└── static/
    ├── css/style.css
    ├── favicon.svg
    ├── vendor/three/         # three.js r160（本地化）
    └── js/
        ├── app.js            # 前端主控制器（四个模块的路由与渲染）
        ├── scene.js          # three.js 视口：相机/光照/环境反射/模型装卸/剖视高亮/拾取
        └── models.js         # 17 个元件的三维模型构建器 + 动画
```

## API 一览

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| GET | `/` | 教学系统首页 |
| GET | `/api/meta` | 元信息、分类、一次系统图数据 |
| GET | `/api/components` | 元件列表，支持 `?category=primary\|secondary`、`?q=关键字` |
| GET | `/api/components/<id>` | 元件详情（完整知识条目） |
| GET | `/api/categories` | 分类列表（含各分类现有元件数，新增元件时 category 从这里挑） |
| GET | `/api/search?q=` | 按名称/英文名/文字符号检索 |
| GET | `/api/quiz?n=8` | 随机抽取自测题（选项顺序已打乱） |
| GET | `/api/operations` | 倒闸操作实训数据 |
| GET | `/api/health` | 健康检查 |
| POST | `/api/components` | **新增元件**，body 为完整元件对象 |
| PUT / PATCH | `/api/components/<id>` | **修改元件**，只覆盖 body 里出现的字段（id 不可改） |
| DELETE | `/api/components/<id>` | **删除元件**，只从数据里摘掉，图片与模型文件保留 |

### 增删元件怎么用

```powershell
# 新增：id 唯一（同时决定实物图与模型的文件名），category 从 /api/categories 里挑，
# model 指定复用哪一个现有 3D 构建器（不填用默认模型）
$body = @{
  id='smart_mccb'; name='智能塑壳断路器'; en='Intelligent MCCB'
  category='primary'; textSymbol='QM'; tagline='带计量与通信的塑壳断路器'
  symbol='<svg viewBox="0 0 120 120">...</svg>'
  structure=@(@{part='body'; name='本体'})
  sizeMm=@(107,165,86); model='mccb'; accent='#4cc9f0'
} | ConvertTo-Json -Depth 5

Invoke-RestMethod -Uri http://127.0.0.1:5000/api/components -Method Post `
  -Body ([Text.Encoding]::UTF8.GetBytes($body)) -ContentType 'application/json'
```

三点约定：

1. **`model` 字段**决定新元件用哪个现成的 3D 构建器（`mcb` / `mccb` / `contactor`…），
   复用模板时元件身份仍按自己的 id 走，尺寸缩放与默认状态都按 id 查；
2. **每次写回前自动备份** `data/components.json.bak`（整份重写会重排 JSON 空白，内容不变）；
3. **删除只摘数据、不删文件** —— 实物图与模型都留着，误删后重新加回来立刻可用。
   新增元件时把实物图按 `<id>.png`（或 `.jpg`）丢进 `static/images/` 即可自动生效。

## 设计说明

### 图形符号

所有元件均提供符合国标的图形符号（SVG），数据存放在 `components.json` 的 `symbol` 字段中，
前端直接内联渲染，因此 **系统图中的符号与知识面板中的符号完全一致**，无需重复维护。

### 低压配电系统图的构成

低压图按真实低压配电室的主接线组织，母线下方共九条支路：

```
变压器 → 万能式断路器 → 计量 CT → 0.4kV 母线
  ├─ 浪涌保护器（接地）
  ├─ 复合开关 → 串联电抗器 → 并联电容器（接地）   无功补偿柜
  ├─ 双电源转换开关 → 重要负荷（消防/应急）
  ├─ 塑壳断路器 → 变频器 → 调速电动机
  ├─ 塑壳断路器 → 软起动器 → 软起电动机
  ├─ 塑壳断路器 → 接触器与热继电器 → 直接起动电动机
  ├─ 塑壳断路器 → 剩余电流继电器 → 照明与插座负荷
  └─ 塑壳断路器 → 微型断路器 → 终端用电设备
  ── 底部虚线 RS485 总线：火灾监控 / 电力仪表 / 多回路仪表 / 无线测温 / 网关 → 监控主机
```

### 真实尺寸建模

每个模型构建器的第一段都标注了**元件对应的真实产品外形尺寸（mm）**，并通过 `mmScale()` 换算到场景单位：

```js
// 真实尺寸：宽 800 × 高 2300 × 深 1500 mm（KYN28A-12 中置式铠装移开式开关柜）
const K = mmScale([800, 2300, 1500], 3.0);
const W = 800 * K, H = 2300 * K, D = 1500 * K;
```

这样得到两个好处：

1. **元件内部比例真实** —— 开关柜是"窄而深"的柜体、SPD 是"宽而扁"的模数化模块、接触器是"窄而深"的立式结构，不会出现比例失真；
2. **元件之间比例真实** —— 所有元件共用同一个「毫米 → 场景单位」系数，相对大小与实物一致。

> **修订记录**：早期版本里每个元件都被各自缩放到 3.2 单位，
> 导致 2300mm 的高压开关柜与 85mm 的微型断路器在屏幕上一模一样大，
> 相对尺寸完全丢失。现已改为全局统一换算（见下节）。

### 全局真实比例

`data/components.json` 里每个元件都带 `sizeMm: [宽, 高, 深]`（mm），
场景用**同一个**换算系数把它映射成场景单位：

```js
const TARGET_UNITS = 3.2;              // 最大元件在场景中的高度
const REF_MAX_MM   = 2600;             // 最大元件（电容器成套装置）
const MM = TARGET_UNITS / REF_MAX_MM;  // 单位 / 毫米 —— 所有元件共用
```

于是 62mm 的控制按钮只有 0.076 单位，2600mm 的电容器成套装置有 3.2 单位 ——

| 元件 | 真实最大尺寸 | 场景尺寸 | 相对最小元件 |
|---|---:|---:|---:|
| 并联电力电容器 | 2600 mm | 3.200 | 41.9× |
| 高压开关柜 | 2300 mm | 2.831 | 37.1× |
| 电力变压器 | 2100 mm | 2.585 | 33.9× |
| 高压断路器 | 700 mm | 0.862 | 11.3× |
| 微型断路器 | 85 mm | 0.105 | 1.4× |
| 控制按钮 | 62 mm | 0.076 | 1.0× |

跨度 **41.9 倍**。因为差距这么大，配套做了三件事让"大"和"小"都能看清、也都能读出来：

- **相机自适应取景** —— 用包围球半径 + 横竖视场角求距离，任何量级都完整入画；
- **展台与网格自适应** —— 展台半径取元件最大占地的 2.2 倍；网格单元取「1 / 2 / 5 × 10ⁿ」的
  整齐真实长度（约每 6 格跨过元件一次），格距显示在视口下方，网格本身就是一把可读的比例尺；
- **场景内参照标尺** —— 按"不超过元件最大尺寸"的阶梯（50 / 100 / 200 / 500 / 1000 … mm）
  选一根立杆，顶部用 Sprite 标出实际长度，相当于一张地图比例尺。

### 模型精度的三道保障

1. **逐件对照真实外形尺寸** —— 每个元件在知识面板顶部、参数表首行与视口标题栏都标注「外形尺寸」，可直接核对；
   构建器内部一律用 `mmScale(真实宽高深, 目标尺寸)` 换算，杜绝"随手画个差不多"。
   已按真实尺寸重构的模型包括：高压断路器、母线、熔断器、微机保护装置、电压互感器、
   接线端子排、指针式仪表、智能电动机保护器、电气火灾监控探测器、高压开关柜、
   浪涌保护器、交流接触器、微型断路器。
2. **比例自动审计** —— 把 34 个模型的包围盒归一化后与真实产品比例逐轴比对，
   偏差超过 13% 即判为不合格。当前 **0 / 34 超标**，最大偏差 12%（避雷器）。
3. **主体 / 附件分离** —— 导轨、外接互感器、接地引线等附属件用 `aux()` 标记：
   它们照常渲染，但不参与尺寸归一化，避免"一段长导轨把设备主体压小"；
   描边线与铭牌贴片用 `decor` 标记，不参与投影与取景。

相机改为**按模型包围盒自适应取景**（包围球半径 + 横竖视场角求距离），
所以又宽又扁的母线排和又高又瘦的开关柜都能完整、饱满地铺满画面。

### 实体外观 + 按需剖视

**默认一切都是结实的实体**，从外面看不到内部，和真实产品一致 ——
柜门是喷塑钢板（只开一块钢化玻璃观察窗）、真空灭弧室是陶瓷外壳、
熔管是陶瓷管、塑壳 / 微断 / SPD / 变频器外壳都是不透明的阻燃壳体。

唯一保留透明的是**中间继电器的透明外壳** —— 那是真实产品本身的特征。

需要讲解内部构造时，有三种方式，都不影响默认的实物外观：

1. **「剖视」按钮** —— 把所有外壳变透明，整体剖开（材质工厂的 `shell` 参数记下了每个外壳该用的透明度）；
2. **直接点模型里的零件** —— `setFocus()` 会让外壳自动让路，只把那一个零件露出来，其余虚化，是**局部**剖视；
3. **悬停「结构组成」条目** —— 同上，鼠标扫过去就逐个剖开。

实现上，外壳材质带 `userData.shell` 与 `userData.xrayOpacity`，
而 `userData.base` 记录的始终是**实体状态**，所以退出剖视 / 退出聚焦都能准确还原，不会渐变回半透明。

### 影棚渲染

这一层决定"像不像真实拍出来的产品照片"：

- **默认写实风格** —— 早期默认是 CAD 哑光（低金属度、无清漆），那是刻意做出来对照工程图的，
  看起来自然"不真实"。现在默认写实：烘漆柜面带清漆、拉丝金属、瓷釉高光；CAD 只是可选项。
- **竖向长条灯** —— 环境贴图里加了两条竖直的亮带。抛光铜排、瓷套、镀锌件上那两条
  平行的竖直高光就是这么来的；没有它们，金属件只有一团漫反射，怎么看都像塑料。
- **镜面反射地面** —— `Reflector` 镜面 + `ShadowMaterial` 阴影承接层。
  设备倒影落在抛光地面上，是产品摄影最有效的"实物感"来源；方向光的真实投影也不会丢。
- **制造细节** —— 百叶通风孔、沉头螺钉、内嵌拉手、铰链、风机格栅。
  这些特征占的屏幕面积很小，却是「这是一台真实设备」和「这是一个方块」之间的全部差别。

### 为什么不换 three.js

**three.js 不是瓶颈，几何体来源才是。** three.js 本身就支撑着大量产品级在线配置器，
PBR、环境反射、后期处理、镜面地面该有的都有。真正的问题在于：
程序化生成的几何体是"用二三十个方块和圆柱拼出来的设备"——
再怎么打光，它也只可能是拼出来的样子。

所以正解是**换模型来源，不是换渲染引擎**：

| 方案 | 质量 | 可行性 |
|---|---|---|
| 导入真实 glTF 模型 | 质变 | 加载管线已就位，见下 |
| 厂商 BIM/CAD 库（施耐德、西门子、ABB）下载 STEP/Revit 再转 glTF | 质变且型号精确 | 转换需要 Blender / FreeCAD，**必须在本机做** |
| 继续打磨程序化模型 | 量变 | 已迭代多轮，边际收益递减 |
| 换 Babylon.js / model-viewer | 几乎无差别 | 渲染引擎不是瓶颈 |

#### 怎么用：丢文件进去就行，不用改代码

把 glTF / GLB 按元件 id 命名，放进 `static/models/`：

```
static/models/switchgear.glb    高压开关柜
static/models/breaker.glb       高压断路器
static/models/mcb.glb           微型断路器
```

- 加载器先 HEAD 探测该文件，**存在就用它，不存在自动退回程序化模型** ——
  可以一个一个换，任何时候都不会中断教学功能；
- 尺寸不用管：仍按 `sizeMm` 走全局统一比例，真实模型会自动缩放到正确大小；
- **结构联动**：导出时把节点按 `structure[].part` 命名（如 `pole` / `chamber` / `contacts`），
  节点名会自动接上"结构组成"面板的高亮与剖视；找不到命名节点就向上找第一个有名字的父节点；
- **动画**：glTF 里带动画片段时，第一条会被当作"运行 / 停运"的切换动作（正放 / 倒放）；
- 外部模型面数高，CAD 描边会自动跳过，避免整套结构被边线糊住；
- 用到的元件在视口标题栏会打一个绿色的「真实模型」标签，一眼能分清哪个是真的。

#### 先验证效果：本机一条命令

不想等真实型号，可以先拿几个**真实 PBR 模型**看质量差距（不是电气设备，只为对照渲染质量）：

```powershell
# 三个官方 PBR 真模型（金属 / 玻璃 / 家电级贴图），来源 three.js 官方仓库
Invoke-WebRequest "https://raw.githubusercontent.com/mrdoob/three.js/r160/examples/models/gltf/IridescenceLamp.glb"    -OutFile "static\models\indicator.glb"
Invoke-WebRequest "https://raw.githubusercontent.com/mrdoob/three.js/r160/examples/models/gltf/AnisotropyBarnLamp.glb" -OutFile "static\models\meter.glb"
Invoke-WebRequest "https://raw.githubusercontent.com/mrdoob/three.js/r160/examples/models/gltf/Coffeemat.glb"           -OutFile "static\models\contactor.glb"

python server.py   # 重启后刷新，这几个元件会打上「真实模型」标签
```

看完**直接删掉 `static/models/` 里的文件就自动恢复**，不会留下任何副作用。

#### 真实型号从哪里拿

| 来源 | 内容 | 格式 | 备注 |
|---|---|---|---|
| [施耐德电气 BIM 库（中国）](https://www.schneider-electric.cn/zh/work/support/building-information-modelling/) | 中低压电气设备，型号精确 | Revit | 公开 |
| [西门子 BIM/CAD 数据门户](https://www.siemens.com/global/en/products/buildings/digital-building-lifecycle.html) | 8500+ 产品 | STEP / IFC | 公开 |
| [GrabCAD](https://grabcad.com/library/tag/contactor) | 接触器、断路器等工程模型 | STEP | 免费注册 |
| [Meshy](https://www.meshy.ai/) | 有现成 `CJX2 交流接触器` 等模型，**直接给 GLB** | **GLB** | 预制集 CC0 |

> **注意**：Meshy / GrabCAD 上的是通用模型，**不是**你要的 KYN28、VS1 这些具体型号。
> 型号精确只能走厂商 BIM/CAD 库那条路。

#### STEP / Revit → glTF：用内置工具转，不用开 Blender

厂商库给的是 STEP / Revit，浏览器要的是 glTF。这一步已经工具化：

```powershell
pip install gmsh                                    # 几何内核，wheel 自带 OpenCASCADE
python tools/step2gltf.py incoming/                 # 整个目录批量转，输出到 static/models/
python tools/step2gltf.py a.step -o static/models/mcb.glb --tris 80000 --angle 35
```

`tools/step2gltf.py` 的几个关键点：

- **按"体"分组建节点**，节点名取 CAD 里的产品名（自动去掉 `Shapes/…` 这类路径前缀），
  正好对应 `structure[].part`，可直接接上结构高亮与剖视；
- **法线按折边角平滑**（`--angle`，默认 32°）——圆柱面平滑、棱边保持硬边。
  这一步决定模型是"CAD 零件"还是"融化的面团"，是整个转换里最关键的地方；
- **保持原始单位**（STEP 一般是毫米），不做任何缩放，由前端按 `sizeMm` 统一缩放；
- `--tris` 控制目标面数，默认 6 万。

已端到端验证：造一个 54×97×70 mm 的零件 → 导出 STEP → 转回 GLB，
包围盒仍是 `[-27,0,-35] ~ [27,97,35]`，**单位与尺寸零误差**。

#### 你给的那六个站，实测结果

| 站点 | 我这边的连通性 | 下载要求 | 给的格式 |
|---|---|---|---|
| **TraceParts** | 202（反爬拦截） | 免费账号 | STEP / IGES / 各原生 CAD |
| **3D ContentCentral** | 超时 | 免费账号 | STEP / IGES / Parasolid / SolidWorks |
| **GrabCAD** | 200 | 免费账号 | STEP / IGES / 各原生 CAD |
| **PARTcommunity** | 403 | 免费账号 | STEP / IGES（含 Siemens 官方 `.prj`，如 5SL44257CC 微型断路器） |
| **McMaster-Carr** | 200 | 免费账号 | STEP / IGES / SAT / 各原生 CAD |
| **MISUMI** | 200 | 免费账号 | STEP / IGES / Parasolid |

**结论：六家都要免费账号才能下载，没有一家允许匿名直接取文件——所以我无法替你下载。**

但好消息是**转换这步我已经解决了**（见上）。所以完整流程是：

```
你：官网注册免费账号 → 下载 STEP → 丢进 incoming/
我：python tools/step2gltf.py incoming/ → 自动转到 static/models/<id>.glb → 接进程序
```

> 型号精确只能走厂商 BIM/CAD 库（施耐德 / 西门子 / ABB / Eaton）；
> TraceParts、GrabCAD 上的是通用模型，不是你要的 KYN28、VS1 具体型号。

#### GitHub 上的电气模型：KiCad 官方 3D 库（已实测接入）

GitHub 上确实有电气模型，最有价值的是 **`KiCad/kicad-packages3D`**（★511，1.2 GB）——
KiCad 官方电子元件 3D 库，每个零件都有 `.step` 与 `.wrl` 两套，**STEP 来自厂家原始模型**。

目录与本系统元件的对应关系：

| KiCad 目录 | 对应元件 | 内含厂家 |
|---|---|---|
| `TerminalBlock_Phoenix.3dshapes` | 端子排 | 菲尼克斯 MKDS 系列，2~16 位可选 |
| `Relay_THT.3dshapes` | 中间继电器 | Finder / Omron / Fujitsu |
| `Fuse.3dshapes` | 熔断器 | Schurter / Bulgin 熔断器座 |
| `Button_Switch_THT.3dshapes` | 控制按钮 | 插件式开关 |
| `LED_THT.3dshapes` | 指示灯 | 插件 LED |
| `Sensor_Current.3dshapes` | 电流传感器 | |
| `Varistor.3dshapes` | 压敏电阻 / 避雷 | |
| `Transformer_THT.3dshapes` | 变压器 | |

⚠️ **重要限制：KiCad 是 PCB 级的库。** 里面是**焊在电路板上**的小型元件，
不是 DIN 导轨安装的工业件。例如菲尼克斯 MKDS 是 31×11×23 mm 的 PCB 端子排，
而本系统端子排按 48×60×66 mm 的导轨端子排标注 —— **产品类别不同**。
所以这批模型适合做外观参考，尺寸规格仍以 `sizeMm` 的教学数据为准。

**下载路径**（本机实测：`raw.githubusercontent.com` 会被 DNS 拦，走 `ghproxy.net` 代理可行）：

```powershell
# 1) 用 GitHub API 列目录，拿到 download_url，再套代理
#    https://api.github.com/repos/KiCad/kicad-packages3D/contents/Relay_THT.3dshapes
# 2) 代理下载（把 raw.githubusercontent.com 前面加 ghproxy 前缀）
Invoke-WebRequest 'https://ghproxy.net/https://raw.githubusercontent.com/KiCad/kicad-packages3D/master/Relay_THT.3dshapes/Relay_SPDT_Finder_40.41.step' -OutFile incoming\relay.step
# 3) 转换
python tools/step2gltf.py incoming\ -o static\models\ --tris 18000
```

已实测接入的四个（转换后自动落到对应元件 id，视口会显示绿色「真实模型」标签）：

| 输出 | 来源 | 三角面 | 体积 | 真实尺寸 |
|---|---|---:|---:|---|
| `terminal.glb` | Phoenix MKDS-3 6 位 | 44,926 | 1.1 MB | 31.1 × 11.2 × 23.0 mm |
| `relay.glb` | Finder 40.41 | 57,236 | 1.4 MB | 28.5 × 13.0 × 31.6 mm |
| `fuse.glb` | Schurter 0031.8002 | 14,216 | 0.4 MB | 41.0 × 15.0 × 18.5 mm |
| `push_button.glb` | FreeCAD-library 22mm 按钮 | 68,522 | 1.7 MB | 36.0 × 69.0 × 30.0 mm |

#### GitHub 上没有高低压断路器（已逐处核实）

| 仓库 | 结论 |
|---|---|
| `KiCad/kicad-packages3D` | 97 个顶层目录，**没有 Breaker / Contactor 目录** |
| `FreeCAD/FreeCAD-library` | `Electrical Parts/Breakers/` **目录存在但是空的**（只有 0 字节说明文件）；`Fuses`、`Relays`、`Transformers`、`Inverters`、`Power Supplies`、`Lights` **全为空** |
| `GeorgeIoak/3D_Component_Models` | 823 个 STEP/IGES，但全是 **PCB 电子元件**（Molex 连接器等） |
| `stnoah1/mcb` | 名字像断路器，实为 *Mechanical Components Benchmark* 论文数据集，`database/` 只有 3 个 `.py` |

另有硬限制：**GitHub 代码搜索 API 需鉴权（401 Unauthorized）**，
所以无法按「文件内容 + 扩展名」检索 `.step`，只能按仓库名/描述搜。

原因不难理解：GitHub 是代码托管站，高低压断路器是**商业产品**，
其 CAD 模型由厂家作为设计资料发布在自己的 BIM/CAD 库里，不属于开源社区共享的内容；
社区做的是**通用电子元件**（PCB 级），因为那是画板子天天要用的。

**FreeCAD-library 里真正有货的只有两处**：

- `Electrical Parts/Push buttons` —— 7 个真实 22mm 工业按钮 STEP（已接入 `push_button`）
- `Electrical Parts/Electrical Switches` —— LAY37 急停按钮 STEP（15 MB / 9.5 MB，过重）

原始 STEP 保存在 `incoming/`，随时可以用不同精度重转。

### 渲染风格：CAD / 写实

顶栏右侧可一键切换，选择记在 `localStorage`。材质参数在建模期生效，
所以切换风格会让视口重建当前模型。

**CAD（默认，SolidWorks「带边线着色」观感）**

- 每个零件描一圈深色边线 —— 这是 CAD 渲染最标志性的特征：结构关系靠边线表达，
  任何光照条件下轮廓都清晰，最接近工程图纸。边线材质**按 part 分组共享**
  （一个元件只有 5~8 个部位），既省 draw call，又保证结构高亮时同部位的边线一起虚化
- 金属度压到 0.42 以下、粗糙度抬到 0.42 以上，去掉清漆层与强环境反射 ——
  高反射材质在 CAD 视图里会抢戏，光斑盖住形体反而看不清结构
- 彩色轮廓光压到 22%，泛光压到 12%，让形体而不是光效说话
- 透明件例外：保留通透感，只压低环境反射

**写实（产品摄影观感）**

拉丝金属、瓷釉清漆、镜面高光溢出，即上一节描述的影棚效果。

两种风格共用同一套几何、同一套配色与同一套全局比例，只是表面参数与边线不同。

### 视觉质感

模型全部由 three.js 图元程序化生成，为了摆脱"纯色塑料感"，做了五层处理：

1. **程序化表面纹理** —— 用 Canvas 现场生成拉丝金属、磨砂涂装、瓷釉、通风网孔四种 **512×512** 纹理（`surfaceTexture()`），挂到材质的 `map` 上，并开启各向异性滤波。不占用任何外部贴图文件，也不增加网络请求。
2. **清漆层材质** —— 瓷釉绝缘子、烘漆柜面、注塑外壳、玻璃罩改用 `MeshPhysicalMaterial` 并加 `clearcoat`。真实产品表面都有一层薄清漆，加上之后高光会"立"起来，而不是一层灰扑扑的漫反射。
3. **按尺寸自适应分段** —— `segs()` 按半径决定回转体分段数（0.1 → 28 段，0.5 → 48 段，0.9+ → 64 段），细小的螺钉不必浪费面数，而大直径瓷套不会看出棱面；圆环按管壁粗细决定截面圆度。
4. **挤出成型的圆角箱体** —— `roundedBox()` 从"三块方盒 + 四根圆柱"拼接改成 `ExtrudeGeometry` 一次成型，四条竖棱是大圆角、上下缘有一圈 45° 倒角。拼积木的接缝没有了，强光下也不会出现生硬的白边。
5. **影棚布光 + 泛光** —— 用 Canvas 绘制 1024×512 全景环境贴图（顶部三组柔光箱 + 地平线冷色反射 + 地面），经 `PMREMGenerator` 得到环境反射；叠加五个方向光；最后走 `EffectComposer` 后期链路（MSAA 的 HDR 缓冲 → `UnrealBloomPass` → `OutputPass`），抛光金属与银触点的高光会溢出淡淡光晕。

   > 渲染到 RenderTarget 时 three 会跳过色调映射与 sRGB 转换，必须由 `OutputPass` 补上，否则画面会发灰发暗。
   > 泛光阈值要小心：白底幕布自身亮度就是 1.0，浅色主题的阈值定在 **1.0** 才会"只让镜面高光溢出、背景不发雾"；深色主题用 0.74，让指示灯与液晶屏真正发亮。

6. **产品标识与接地** —— 主要设备（开关柜、变压器、塑壳断路器、微型断路器、SPD、接触器）贴有 Canvas 生成的型号铭牌；模型底部按实际占地缩放一张柔和接触阴影，消除"悬空感"。

### 浅色 / 深色主题

默认**白底（浅色）**主题，适合教室投影与讲义截图；顶栏右侧可一键切到深色，
选择记在 `localStorage`，并在首屏绘制前套用（避免闪白 / 闪黑）。

主题不只是换 CSS：

- **UI 层**由 CSS 变量驱动 —— `:root` 定义浅色令牌，`[data-theme="dark"]` 覆盖。
  强调色、分隔线、悬浮玻璃层、遮罩、滚动条都走变量，没有写死的颜色。
- **三维视口**必须一起换 —— `Viewer.applyTheme()` 会重建背景幕布、雾、
  环境反射贴图（换成亮调影棚）、展台材质、网格配色、接触阴影形状，
  以及整套布光强度。否则会出现"白底面板 + 黑底视口"的割裂感，
  而且高反射的铜排、镀锌件会因为反射深色地面在白底上发暗。

### 模型与知识的联动

`components.json` 中每个元件的 `structure[].part` 与 `models.js` 中 `part(object, id)`
标注的 `userData.part` 一一对应。这使得：

- 鼠标悬停知识面板中的"结构组成"条目 → 三维模型对应部位高亮，其余虚化
- 直接点击三维模型上的部件 → 知识面板自动滚动并定位到对应结构条目

### 状态动画

每个模型构建器返回统一接口 `{ root, hasToggle, toggleOn, toggleOff, setOn(on), update(t, on, dt) }`，
`scene.js` 在渲染循环中调用 `update`，实现真空断路器动触头位移、隔离开关刀臂旋转、
继电器衔铁吸合、手车推进推出、指针摆动、熔体熔断等动画。

## 扩展方式

新增一个元件只需三步：

1. 在 `data/components.json` 的 `components` 数组追加一条完整知识条目（含 `symbol` SVG）；
2. 在 `static/js/models.js` 中编写 `buildXxx()` 构建器，用 `part(group, '结构id')` 标注结构；
3. 把 `buildXxx` 注册到 `BUILDERS` 映射表中。

---

## 关于

**渝电预算工作室** · 电气一二次元件三维教学系统

联系：**牟工　QQ 444030973　邮箱 444030973@qq.com**
