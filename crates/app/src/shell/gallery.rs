//! 背景、预览、主题色与命中区域按同一编号查找。0–6 为经典七景。
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Default)]
#[repr(u8)]
pub enum LandscapeId {
    #[default]
    None,
    Neon,
    Lunar,
    Rooftops,
    Farm,
    Wild,
    Mushroom,
    Frontier,
    Toussaint,
    Commonwealth,
    Wulin,
    Unity,
}

pub(super) struct Landscape {
    pub id: &'static str,
    pub label: &'static str,
    pub game: Option<&'static str>,
    pub dark: bool,
    pub artwork: &'static [u8],
    pub preview: &'static [u8],
    pub hotspot: [f32; 3],
    pub egg: &'static str,
    pub clue: &'static str,
    pub duration: f32,
    pub prism: [u32; 3],
    // 纸色、栏底、正文、强调、辅助、发送底色、发送前景。
    pub palette: [u32; 7],
}

macro_rules! landscape {
    ($id:literal, $label:literal, $game:expr, $dark:literal,
     $spot:expr, $egg:literal, $clue:literal, $duration:literal,
     $prism:expr, $palette:expr) => {
        Landscape {
            id: $id, label: $label, game: $game, dark: $dark,
            artwork: include_bytes!(concat!("../../assets/", $id, ".webp")),
            preview: include_bytes!(concat!("../../assets/previews/", $id, ".webp")),
            hotspot: $spot, egg: $egg, clue: $clue, duration: $duration,
            prism: $prism, palette: $palette,
        }
    };
}

// 共用唯一一份原画及缩略图。在优化构建中，const 表会把图片复制到多个代码生成单元。
static GALLERY: [Landscape; 11] = [
    landscape!("neon", "霓虹港", None, true,
        [0.816, 0.459, 0.162], "港湾末班车", "点亮右岸高塔，等候末班车", 4.8,
        [0xff52ab, 0x8e62ff, 0x12edef],
        [0x17162f, 0x211f42, 0xe8ecf4, 0x49e3ef, 0xff80bd, 0x52def2, 0x17162f]),
    landscape!("lunar", "月球表面", None, true,
        [0.697, 0.33, 0.128], "卫星过境", "点击地球，寻找过境的卫星", 4.8,
        [0xe6f2ff, 0x86b8f7, 0x64dcff],
        [0x181e26, 0x252e39, 0xe8ecf4, 0xa2d6ff, 0xe3eefa, 0x92cfff, 0x181e26]),
    landscape!("rooftops", "暮色穹顶", None, true,
        [0.89, 0.529, 0.136], "山城灯火", "轻点铜穹顶，唤醒山城灯火", 4.8,
        [0xffe1a1, 0xda843b, 0xf2bc74],
        [0x151b31, 0x212c47, 0xe8ecf4, 0xf6c579, 0xf99d79, 0xeab16b, 0x151b31]),
    landscape!("farm", "春日农场", None, false,
        [0.846, 0.657, 0.117], "雨后彩虹", "点击红谷仓，等一道彩虹", 4.8,
        [0x91c82d, 0x429329, 0x087450],
        [0xfff9e6, 0xfff6d9, 0x3b2f25, 0x396818, 0x936010, 0x467e20, 0xffffff]),
    landscape!("wild", "风之旷野", None, false,
        [0.84, 0.464, 0.166], "旷野长风", "点亮石拱，让风穿过旷野", 4.8,
        [0x32c28a, 0x00886b, 0x0864a1],
        [0xedfbf5, 0xd9f6ef, 0x3b2f25, 0x006653, 0x186f93, 0x007961, 0xffffff]),
    landscape!("mushroom", "蘑菇浅滩", None, false,
        [0.896, 0.57, 0.142], "浮光气泡", "轻点大蘑菇，让气泡升空", 4.8,
        [0xff905e, 0xdd3748, 0x9f2766],
        [0xf3faff, 0xddefff, 0x3b2f25, 0xb73241, 0x216da1, 0xcc3c41, 0xffffff]),
    landscape!("frontier", "西部牧场", None, false,
        [0.9, 0.579, 0.105], "台地落日", "点击牧场风车，等太阳落山", 4.8,
        [0xf5a034, 0xb94f26, 0x883524],
        [0xfff2dd, 0xf9e5c9, 0x3b2f25, 0x983b24, 0x86551e, 0xaf4b2c, 0xffffff]),
    landscape!("toussaint", "陶森特", Some("巫师 3 · 血与酒"), false,
        [0.79, 0.35, 0.16], "暮色蝠群", "点鲍克兰宫殿，看暮色里的蝠群", 6.5,
        [0xffcf7e, 0xa92d51, 0x519478],
        [0xfffaf0, 0xf8eedb, 0x382725, 0x892849, 0x2d6255, 0x902545, 0xfff9ee]),
    landscape!("commonwealth", "联邦废土", Some("辐射 4"), false,
        [0.786, 0.355, 0.195], "辐射风暴", "点击红火箭，唤来辐射风暴", 5.3,
        [0xffbe78, 0xc4492b, 0x60ed97],
        [0xf8f6e8, 0xe5ebde, 0x182f2d, 0x105645, 0xa13321, 0x145c49, 0xf0ffde]),
    landscape!("wulin", "庞镇夜雨", Some("影之刃零"), true,
        [0.824, 0.405, 0.092], "七星连斩", "点击客栈红灯，触发七星连斩", 2.32,
        [0xffd397, 0xff5934, 0x88d4ff],
        [0x111922, 0x18232f, 0xfaf2e7, 0xffc28b, 0xa7d5ec, 0xffa07b, 0x2c1914]),
    landscape!("unity", "巴黎暮钟", Some("刺客信条 · 大革命"), true,
        [0.802, 0.301, 0.093], "信仰之跃", "点击塔楼木梁，纵身一跃", 5.3,
        [0xffc276, 0xe48b56, 0x7fc6ff],
        [0x101a30, 0x192840, 0xf8f5ed, 0xffcf8a, 0xa7daff, 0xebc486, 0x172538]),
];

pub(super) const fn rgb(hex: u32) -> [f32; 3] {
    [(hex >> 16) as f32 / 255.0, ((hex >> 8) & 255) as f32 / 255.0, (hex & 255) as f32 / 255.0]
}

impl LandscapeId {
    pub const ALL_SCENES: [Self; 11] = [
        Self::Neon, Self::Lunar, Self::Rooftops, Self::Farm, Self::Wild, Self::Mushroom, Self::Frontier,
        Self::Toussaint, Self::Commonwealth, Self::Wulin, Self::Unity,
    ];

    pub const fn shader_index(self) -> Option<usize> { (self as usize).checked_sub(1) }

    pub(super) const fn scene(self) -> Option<&'static Landscape> {
        match self.shader_index() {
            Some(i) => Some(&GALLERY[i]),
            None => None,
        }
    }

    pub const fn id_str(self) -> &'static str {
        match self.scene() { Some(s) => s.id, None => "none" }
    }

    pub const fn label(self) -> &'static str {
        match self.scene() { Some(s) => s.label, None => "无背景" }
    }

    pub const fn is_dark(self) -> Option<bool> {
        match self.scene() { Some(s) => Some(s.dark), None => None }
    }

    pub const fn game(self) -> Option<&'static str> {
        match self.scene() { Some(s) => s.game, None => None }
    }

    pub const fn clue(self) -> &'static str {
        match self.scene() { Some(s) => s.clue, None => "" }
    }

    pub const fn egg_name(self) -> &'static str {
        match self.scene() { Some(s) => s.egg, None => "" }
    }

    pub const fn welcome_prism(self, dark: bool) -> [[f32; 3]; 3] {
        let p = match self.scene() {
            Some(s) => s.prism,
            None if dark => [0xc8a5f7, 0x56c6ea, 0x90d8ff],
            None => [0xfac0ad, 0x337772, 0x93bfe5],
        };
        [rgb(p[0]), rgb(p[1]), rgb(p[2])]
    }

    pub fn from_str_id(raw: &str) -> Self {
        Self::ALL_SCENES.into_iter().find(|id| id.id_str() == raw.trim()).unwrap_or_default()
    }
}
