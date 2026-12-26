# 陶森特 · 鲍克兰的黄昏

《巫师 3 狂猎》资料片《血与酒》浅色主题。从葡萄架下越过湖面望去，右侧是鲍克兰的层层塔楼，左侧的阳光穿过葡萄叶，沿着水面一路延伸到雪山脚下。

## 取景依据

- CD PROJEKT RED 用骑士、葡萄园和吸血鬼来介绍这片土地。白昼留给葡萄园，吸血鬼的暗示藏在黄昏。[《血与酒》十周年官方预告](https://www.thewitcher.com/no/en/news/51950/redstreams-the-witcher-3-blood-and-wine-10th-anniversary-stream-is-coming)
- 上城、下城和港口的层次参考了团队环境美术师的实景展示。[Kacper Niepokólczycki 的鲍克兰作品集](https://kacperniepoklczycki.artstation.com/projects/EEroK)与 [Maciej Caputa 的城内建筑](https://cmac.artstation.com/projects/E2yx4)
- 白石红顶塔群、跨崖拱桥和远处的雪山参考了[《血与酒》的游戏画面](https://www.eurogamer.pl/wiedzmin-3-krew-i-wino-premiera-fabula-edycje-i-cena)。为欢迎页重新安排了葡萄架、湖岸和塔楼的位置。原画没有使用游戏贴图，暮色中的点灯和蝠群是为本原型创作的彩蛋。

## 交互

1. 风从左侧葡萄藤吹过。浅云平移，三处金属塔尖依次反光，湖上亮斑沿原画的日光倒影移动。
2. 指针靠近时，葡萄藤轻轻偏转，经过湖面会带起细波。轻点普通背景，风卷起七片虞美人花瓣。落点在湖面上时，还能看到水波向两侧散开。
3. 点鲍克兰宫殿，湖面渐染酒红，宫殿拱廊和港口依次点灯。灯光在水面碎成短线，十二只蝙蝠从塔楼飞向日落一侧。太阳落到雪山背后，约 7.3 秒恢复白昼。
4. [WebGL2 着色器](toussaint.js)按[原画](../../originals/toussaint.png)左上为原点的归一化坐标定位。宫殿触点中心为 (0.79, 0.35)，半径是原画高度的 16%。落日与湖面反光带中心分别位于宽度的 34.4% 与 35.2%。

## 生图记录

使用内置 imagegen 工具。提示词指定 2048 × 1152，工具实际返回 1672 × 941，与前七景的 PNG 原画相同。

```text
Use case: stylized-concept. Asset type: a single premium illustrated desktop wallpaper, 2048 x 1152, wide 16:9, full bleed.
A sun-drenched summertime panorama of Toussaint in The Witcher 3: Blood and Wine, looking outward from vineyard terraces across the lake toward Beauclair, in an original vista and a fresh painterly interpretation, not copying a frame. Create a sweeping, luminous valley with a very specific asymmetrical composition.
RIGHT third, centered x=79%, y=41%: a jewel-sharp silhouette of Beauclair Palace, the magnificent many-levelled cream-white limestone palace on a steep rocky green hill above a cascade of tiny terracotta-roof houses and harbor. It has a spectacular clustered crown of narrow tall round pale towers of unequal heights, warm rusty coral conical spires with gold finials, arched loggias, elegant terraces, a filigree arched stone bridge leaping to a smaller separate rocky crag with a little pavilion at far right, slender cypresses. Tallest palace roof tip at y=24%. Sun breaks across the palace from upper left. The main landmark must fit between 69% and 88% of the width.
LEFT foreground, edge to x=27%: exquisite grapevines with backlit translucent chartreuse lobed leaves on weathered stakes, a few small rich wine-purple clusters and curling tendrils, a couple of slender dark cypresses, tiny crimson poppies among gold grasses. Graceful orderly vineyard rows follow the rolling hills across bottom quarter; a pale path bends down to the water. Bright tranquil turquoise lake with horizontal sunlight glancing across it beneath the city. The distant blue-lilac softly snow-dusted Alpine ridges of Toussaint blend into warm haze low on the horizon.
Middle of the picture deliberately quiet, airy, pale blue with a warm atmospheric gradient into an almost ivory far valley, open water and luminous haze across the center. Huge clean cerulean blue sky fills top half; creamy cumulus banks catching light ONLY at the outer sides, clear open sky through the center. Keep the focal landmarks well to the sides. Strong atmospheric perspective with jewel-like foreground details and soft aerial distances. Beautiful and refined high-end fantasy game environment painting, confident gouache brush shapes, rich and natural balanced colors, pearly summer light, captivating and peaceful. No characters, creatures, letters, logos, icons, game UI, labels, lens flares, borders or watermarks. No panels. Single image.
```
