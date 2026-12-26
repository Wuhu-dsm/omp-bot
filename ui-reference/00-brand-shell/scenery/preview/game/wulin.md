# 影之刃零 · 庞镇夜雨

## 取景依据

- 灵游坊在[《重返庞镇》实机演示](https://pbz.s-game.com/zh-CN/news/return-to-pangzhen-rtx-reveal/)中说明，庞镇源自《雨血》，场景取材于多座中国古镇，细雨长年不断。画面参考了[演示封面](https://pbz.s-game.com/assets/images/news/5.png)的阴天山色和屋檐剪影，以及[庞镇远景](https://www.gram.pl/news/phantom-blade-zero-robi-wrazenie-w-pang-town-zobaczcie-nowy-gameplay)中的层叠楼阁与[街巷近景](https://www.tweaktown.com/news/107160/phantom-blade-zero-could-be-the-next-black-myth-wukong-style-breakout-hit-from-china/index.html)里的湿石反光。
- 制作人在 [PlayStation 开发者手记](https://blog.playstation.com/2023/05/24/phantom-blade-zero-a-new-beginning-in-a-long-journey/)中介绍了功夫、机械和暗色调的组合。左侧旧木梁、滑轮和铁链沿用这组材料语言。
- [蛇年实机演示](https://pbz.s-game.com/zh-CN/news/year-of-the-snake-trailer/)展示了七名剑客和红绳机关。彩蛋把两者转译为灯笼与残旗间的七次连斩。

这幅原画把古镇推到入夜时分，重新安排了客栈、灯笼、残旗和街道的相对位置。夜色、灯光和「七星连斩」均为本原型的创作，未复刻游戏画面，也不代表庞镇关卡里的特定招式或事件。

## 互动

- **看雨**　近雨、远雨以不同速度斜落，雨点在地面扩成扁椭圆。左侧残旗迎风，右侧灯笼的摆动传到流苏和地面的暖色倒影。
- **移光**　指针扫过湿瓦，冷光落在明暗交界。移到灯旁，火光和倒影同步变暖。移到积水，水波绕指针散开。
- **试刀**　单击空处，刀锋随所在半屏由外向内上挑。落点下方对应的路面随之泛起涟漪。
- **七星连斩**　单击右侧客栈的红灯，沿红绳从灯笼向残旗依次斩出七刀，最后一刀拖长。灯火和旗尾逐渐复位。热区为原图坐标 `(.824, .405)`，半径按原图高的 `9.2%` 计算。

## 原画与着色器

[原画](../../originals/wulin.png) 由内置 `imagegen` 工具生成，实际尺寸为 1672 × 941，保留原始像素。[WebGL 2 着色器](wulin.js) 以原画左上角为原点，按客栈台阶、石栏和街口划定水面，镜头裁切后仍以画中灯笼位置判定彩蛋。

### 最终生成提示词

```text
Use case: stylized-concept. Asset type: one finished illustrated desktop wallpaper, wide 16:9 landscape, 2048 x 1152, full bleed.
Original environmental artwork of rain-soaked Pangzhen Township, inspired by the dark Chinese kungfupunk atmosphere of Phantom Blade Zero. No characters. A quietly magnificent, haunted panorama, looking down a broad ancient flagstone street glazed in rain, framed by weathered Chinese timber shopfronts and layered black clay tile roofs with refined sharply upswept ridge ends. An ancient Chinese hill town built in rising layers, bare crooked trees, distant watchtowers and gabled roofs falling away into luminous mineral blue-grey mountain fog. Deep blue hour, after the last daylight, dark inky peacock and graphite shadows with sharp slivers of wet silver on glazed tiles and broken amber and ruby reflections in shallow puddles. Visceral and exquisite, restrained yet dramatic lighting.
Composition is essential. Low, eye-level wide establishing shot, a distinctive multi-storey old inn looms on the RIGHT side with curved eaves and dark wooden carved lattice balconies stacked in silhouette. One beautifully shaped, medium-size, glowing vermilion ribbed silk lantern hanging on a chain under the inn's projecting eave at x 80%, y 40%, an ember-like orange core and red tassel makes it the emotional focal point. A few smaller warm windows down in the street. At the LEFT near x 22%, a ragged crimson pennant tied to a patinated iron pulley with a delicate slack chain on a slanting wooden beam above an old stone parapet, bare branches and receding rooflines. Keep the center x 38–70% and top quiet, generous medium-dark smooth rain mist and low contrast receding silhouettes, atmospheric depth, NO central object, no light in center. Let the street open into fog. In the bottom quarter, spacious uneven wet stone slabs with broad mirror-like puddles catching vivid elongated vertical reflections of that glowing lantern and warm windows beside cool sky reflections. Low diagonal perspective lines leading into depth.
Premium hand-painted AAA environment concept art with elegant ink-wash edges, crisp readable silhouettes and selective richly tactile brushwork, cinematic chiaroscuro, handsome stylized realism. Rain atmosphere but leave falling raindrops to the shader, no bright rain streaks. Original viewpoint and original architecture. Ancient China only. No people, animals, modern items, text, lettering, signs, calligraphy, glyphs, UI, logos, watermark, frames or borders. Single image.
```
