# 联邦废土 · 红火箭维修站

《辐射 4》浅色主题。顺着庇护山丘到康科德的路望去，车棚上的红火箭比路牌更先进入视线。旧车尾翼、车棚红漆和路面上发白的双黄线把视线带回开阔的公路。

## 取景依据

- [Bethesda 官方时间线](https://fallout.bethesda.net/en-US/news/fallout25-presents-the-fallout-timeline)将《辐射 4》的故事放在 2287 年的波士顿及周边联邦废土。[Prima Games 的聚落指南](https://primagames.com/eguides/fallout-4-eguide/data/workshops/workshop-settlements)和 [Gamer Guides 的开篇路线](https://www.gamerguides.com/fallout-4/guide/walkthrough/sanctuary/out-of-time/a-long-cold-sleep)交叉确认了庇护山丘外通往康科德的这处废弃维修站。
- [NVIDIA 的游戏实景对照](https://images.nvidia.com/geforce-com/international/comparisons/fallout-4/fallout-4-nvidia-dynamic-super-resolution-interactive-comparison-001-1920x1080-vs-3840x2160.html)用于核对挑檐、车库、锈蚀材质与晴天空气感。[红火箭站的辐射风暴实机截图](https://klcollins.org/2016/05/30/fallout-4-the-red-rocket-in-a-rad-storm/)用于核对绿云和电光。
- [Bethesda 的 Steam 商店说明](https://store.steampowered.com/app/377160/Fallout_4/)介绍了 V.A.T.S. 的辅助瞄准和慢动作。这里借用瞄准和磷光显示器的视觉语言，自行设计扫描反馈。
- 构图、报废车位置、天空留白和无字车棚均为本次原画的创作选择。闪电给油泵短暂供电是原型彩蛋。没有提取游戏素材，也没有逐帧复刻游戏画面。

## 交互

1. 风吹过两侧的草梢，远处柏油路泛起热浪，浮尘横穿公路。把指针从天空移到红漆上，可以看到尖锐的反光逐渐出现。接近火箭时，棚灯与两只油泵的表盘会亮起。
2. 单击普通背景，绿磷扫描从落点扩散，经过车身、树梢和建筑时显出轮廓。四角准线收拢后自行消退，约 1.73 秒结束。
3. 点击红火箭，辐射云从右向左推过。约 1.6 秒时第一道闪电击中火箭尖端，棚灯短暂恢复供电。约 3.2 秒时第二道闪电落在路旁斜电杆上，至 6.3 秒回到晴天。两次放电都采用局部发光。
4. 所有物件坐标以原画左上为原点。原图火箭尖端为 (0.825, 0.172)，电杆为 (0.182, 0.440)，棚灯为 (0.675, 0.647)，两只表盘为 (0.658, 0.752) 与 (0.746, 0.743)。[GLSL 源码](commonwealth.js)按共享的取景变换采样 [PNG 原画](../../originals/commonwealth.png)。

## 生图记录

使用当前内置 imagegen 工具。提示词中指定 2048 × 1152，实际返回 1672 × 941，保留原始 PNG。

```text
Use case: stylized-concept. Asset type: one exquisite, premium illustrated environment wallpaper for a light desktop theme. 2048 x 1152, wide horizontal 16:9 full bleed.
Primary request: A quiet, luminous afternoon along the broken two-lane road between Sanctuary Hills and Concord, in the post-nuclear Massachusetts Commonwealth of Fallout 4. An original scenic establishing view of the Red Rocket truck stop as seen at a distance across dry straw-colored grass, looking along the road, rendered as masterful hand-painted environment art rather than a game screenshot. Exquisitely composed and inviting at first glance, abandoned and weather-beaten on closer inspection. Storytelling through materials and silhouette.
Layout is critical: Low horizon, unusually generous sky. Place the landmark on the RIGHT side of the image, NOT center. Its unmistakable rusted vermilion 1950s retro-futurist pointed rocket sculpture with three elegant flared tail fins and needle nose stands tall, tilted slightly right on spindly metal struts on the garage canopy. The rocket's tip is at x=81%, y=22%, its body centered x=79%, y=37% against clear blue sky. Below it on the right edge only, a low ruined single-story cream metal and brick motor service garage, striped chipped enamel red trim, sweeping rounded streamline canopy, two abandoned fuel pumps, crooked metal supports, dark open work bay, fallen roof sign letters gone.
Balance at lower LEFT, near x=20%, with the partly sunken, faded oxidized turquoise shell of a retro-futuristic 1950s atomic car with a flamboyant tailfin and chrome bumper on the verge, a leaning wooden utility pole with slack hanging wire exiting LEFT, a few graceful tall dead bare tree silhouettes. Shrubs and tufts of honey blond grass catching low sunlight in the bottom corners. Cracked road sweeps from the bottom edge into a misty gap between low rolling New England hills and a distant skeletal tree line. Keep the middle 44% quiet, bright, pale, low-contrast, open to the sky; nothing tall there. No mountains, no desert, no cacti, no city.
Art direction: sophisticated cinematic gouache and digital matte painting, a restrained nod to mid-century optimistic Americana advertising art, precise beautiful angular shapes, delicate worn textures, warm sunlight from upper left, cool luminous shadows, high-key airy pale turquoise to powder blue sky, a few pearly wisps and handsome billowing sunlit cumulus near the edges, a veil of golden haze on the horizon. Dry ochre, faded cream, gunmetal blue, verdigris, bold vermilion rocket. No sepia. Match the scale of a vast world; no closeups. Gorgeous refined visual rhythm.
Constraints: no human or animal figures, no familiar characters, absolutely no text, letters, numerals, logos, watermark, graphics, UI, framing or collage. Single original painting, no existing game assets.
```
