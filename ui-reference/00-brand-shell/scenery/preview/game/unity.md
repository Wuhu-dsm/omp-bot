# 巴黎暮钟 · 塞纳河上的信仰之跃

《刺客信条 大革命》深色主题。暮色压低了屋顶的轮廓。圣母院的玫瑰窗和对岸的壁灯先亮起来，塞纳河把晚霞和桥上的灯火映在一起。

## 取景依据

- 《大革命》以 1789 年的巴黎和法国大革命为背景。原画用石砌河岸、拱桥、密集的烟囱和坡屋顶表现旧城，取景参考了[育碧游戏介绍](https://www.ubisoft.com/en-us/game/assassins-creed/unity)与[官方商店的屋顶实景](https://store.ubisoft.com/uk/assassins-creed-unity/56c4947a88a7e300458b45d6.html)。
- 圣母院保留正面双塔、玫瑰窗、飞扶壁和屋脊尖塔。育碧历史顾问说明，游戏里的圣母院结合了革命时期和 19 世纪修复后的外观。[育碧开发团队访谈](https://news.ubisoft.com/en-gb/article/3pd6wsYltA3mxaOFOwuLbX/save-notredame-on-fire-invites-players-to-rescue-relics-in-a-vr-escape-room)
- 本作的鹰眼会让环境暂时染上蓝光，波纹边缘向外扩散。游戏中部分收集路线从教堂或楼顶跃向干草车。[育碧的鹰眼演变介绍](https://www.ubisoft.com/en-us/game/assassins-creed/news/QY8tzBhcLR3IxPf59F5rr/the-evolution-of-assassins-creeds-eagle-vision)及 [Prima Games《大革命》地图与收集指南](https://primagames.com/eguides/assassins-creed-unity-eguide/side-quests/maps-collectibles)
- 原画为工作台重新安排了双塔、河道、木梁和小广场的相对位置。三色旗、雨后石板和灯影用来衬托暮色。角色是为原型设计的小型剪影，文件中没有使用游戏模型、贴图或角色肖像。

## 交互

1. 将指针移过屋顶和河面，观察湿石反光、窗灯和水波。右上方的三色旗迎风摆动。
2. 轻点空处，蓝白色鹰眼脉冲扫过城市，依次勾亮建筑边缘和窗灯。
3. 点右上方伸出的木梁，观察信仰之跃。剪影屈膝蹬梁、张臂跃出，在空中翻身落进草车。鸽群惊起，干草飞扬。按 `F` 进入纯风景可看完整轨迹。
4. [原画](../../originals/unity.png)的坐标从左上角开始，向右和向下分别递增至 1。[着色器](unity.js)按画中位置对齐木梁和干草车。梁端起跳点约为 (0.797, 0.303)，草堆顶约为 (0.681, 0.811)，玫瑰窗中心约为 (0.279, 0.471)。

## 生图记录

使用内置 imagegen 工具，初稿及定稿尺寸均为 1672 × 941。第一稿的草车位于木梁正下方。第二次用初稿作为输入，把草车移向左侧，给展开双臂和入草前的翻转留出空间。

### 初稿

```text
Use case: stylized-concept. Single premium illustrated desktop wallpaper, 2048 by 1152, wide 16:9, full bleed, NO figures.
Paris, the French Revolution, as seen from the dizzying heights of the old city rooftops in the historical setting of Assassin's Creed Unity. An original painterly vista, no copied game frame or assets. Late blue hour after rain, a sweeping vista across the Seine from the side of a tower on the Left Bank towards Notre-Dame. Ultra beautiful dramatic twilight, velvety ink indigo sky filling most of the top half, silhouettes of layered clouds rimmed in apricot light, a narrow band of molten gold at the horizon near the left, violet distance haze, pale gold light brushing historic limestone and glittering in broken ribbons down the river, hundreds of subtle tiny amber windows. Deep dark blue overall with sophisticated luminous light, gorgeous peaceful atmosphere of anticipation.
Composition is critical. LEFT third around x27%, y41%: monumental Notre-Dame de Paris perfectly recognizable, close enough for fine Gothic tracery. Three-quarter view of west facade toward camera with the distinctive matched pair of broad square flat-topped belfries, pointed arched louvres, luminous round rose window between them lower down and three large pointed-arch doors. Behind them the long lead roof, flying buttresses, one slender crossing spire. The cathedral is framed by dense late 18th-century slate roofs and chimney pots. A stone arch bridge over the gently curving Seine receding at mid-height. CENTER quiet, soft haze and low-contrast distant rooftops.
RIGHT edge: close side view of part of a tall weathered limestone tower at far right. At a third of the height FROM THE TOP, a single narrow horizontal cantilevered timber scaffold beam projecting from the tower towards the LEFT out into empty air, with its exposed left tip at x81%, y31% clearly silhouetted against the lighter sky. Short blue rope tied around the timber, slim gold rim light along its top. A modest blue-white-red French tricolor flies from a flagpole attached to the tower well ABOVE the beam. Far DOWN BELOW the beam at bottom right, at x68%, y84%, we see a small, clearly visible unattended wooden two-wheeled hay cart heaped high with loose sunlit golden straw (8 percent of the picture width) parked in a rain-dark cobbled square, beside a warm wall lantern. Absolutely clear open air between the timber and the hay cart, no other beams. The cart sits on solid ground among roofs at the near bank of the river.
Painterly cinematic matte painting with the precision of a fine historic architectural engraving in its focal details, elegant atmospheric depth, rich nocturnal blues and warm gold highlights. No people, no characters, no animals, no modern buildings, no Eiffel Tower, no advertising, absolutely no text, logo, interface, lettering, icons or border. Single image.
```

### 调整落点

```text
Use case: precise-object-edit. Input Image 1 is the edit target. In this beautiful illustrated landscape make ONE precise change: Move the entire small hay cart LEFT by a little more than its own full width so it now rests at x=69% of the image instead of 81%. The top of its straw should be EXACTLY beneath the third illuminated bridge lamp counting from the right (the light in the water about 69% across the image). The top of the straw should be at y=83% of image height. Enlarge the cobblestone courtyard towards the LEFT slightly to accommodate. The hay cart must be CLEARLY TO THE LEFT of the end of the wooden beam above it, with a gap in horizontal projection of at least one chimney width. Leave only bare wet cobbles and light reflections in the cart's previous location next to the wall lantern. Do not move the wooden beam at all. Exactly one cart. No new people, objects, text or marks. Preserve all other details, including the precise composition, aspect ratio, cropping, stone tower, horizontal wooden beam, cathedral, flag, chimney pots, sky and lighting. Maintain the same quality and resolution.
```
