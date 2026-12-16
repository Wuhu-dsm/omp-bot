/** 16 × 16 像素原画。每行 8 格时左右镜像；不对称的人物按整行绘制。 */
const portraits = [
  // 赤狐
  ['#ff903c #d7562a #ffcb64 #fff1cf', `
.#......
.##.....
.#a##...
.#abc###
.#bbaacc
.#baaaca
.#aaacaa
#aaddaaa
#ab##aaa
#da##aad
.#dadddd
..#ddd##
...#ddd#
....#ddd
.....###`],
  // 青蛙
  ['#61d68e #299d79 #baf38d #fff3c7', `
........
..####..
.#ccca##
.#caaaaa
.#a##aac
.#a##aaa
#caaaaaa
#aaaabbb
#appaaab
#baadddd
.#bddddd
.#bbdddd
..##bbdd
....####`],
  // 雪兔
  ['#fff8fa #b9b6e8 #f99cae #ffccd4', `
..##....
.#aa#...
.#acb#..
.#adc#..
.#adc#..
.#aab###
..#aaaaa
.#aaaaaa
.#aaaaaa
#aaa##aa
#aaa##aa
#addaaac
#baaaaa#
.#baaaaa
..#bbbbb
...#####`],
  // 熊猫
  ['#fff9ec #c4d4e1 #414065 #727399', `
........
..###...
.#dcc###
#cc#baaa
#c#baaaa
##baaaaa
.#aaccaa
#bac##ca
#acc##ca
#accdcaa
#bpaabb#
.#baaaab
..#baaaa
...#bbbb
....####`],
  // 蓝企鹅
  ['#4186e8 #3051a9 #ffb542 #f0fcff', `
.....###
...##aaa
..#aaaaa
.#aaabba
.#aadddb
.#addddd
.#add##d
.#add##d
.#adddcc
.#abdddc
#baddddd
#baddddd
##bbdddd
..##aaaa
..#cc###
...##...`],
  // 橘虎
  ['#ffb940 #d76c24 #76423f #ffefcb', `
.###....
.#aa####
#abbaaac
#abacaac
.#aaaaac
.#ccaaaa
#aaaaaaa
#ccaa#aa
#aaaa#aa
#caddddc
.#adddd#
.#bdddda
..#baddd
...#bbba
....####`],
  // 夜枭
  ['#ac89ed #6554ac #ffcb4f #fff5de', `
.#......
.##....#
.#a####a
.#baaaaa
.#bbaaab
.#adddda
#add##dd
#bdd##dd
#baaddac
.#bbbacc
.#babbbc
..#aaabb
...#abbb
....####`],
  // 霓虹六角恐龙
  ['#ff91ac #c04986 #ffd2df #fff1e0', `
........
........
.##.....
.#a#..##
#.#b##cc
#a##acca
.#b#accc
#.##acc#
#a#accd#
.#b#cpcc
#b##accb
##..#acc
....#aaa
.....###`],
  // 戴耳机的程序员
  ['#9660e8 #50389b #59e4ea #ffcdab', `
......####......
....##aaaa##....
...#aaaaaaab#...
..#aaabaaaabb#..
..#aabdaabbab#..
.#aabddabdddab#.
.#abdddbddddd##.
.##dd##ddd##dd#.
#c#dd##ddd##d#c#
#c#dpdddddddp#c#
#b#dddd##dddd#b#
.##bddddddddb##.
..#bb#dddd#bb#..
...##b####b##...
....#acbbca#....
...#bbccccbb#...`],
  // 飞行员
  ['#edf6ff #7588b4 #49dcec #bd805a', `
.....######.....
...##aaaaaa##...
..#aaaaaaaaba#..
.#aaa######bab#.
.#aa#cccccc#bb#.
.#a#cc######ab#.
#a#cc#dddddd#bb#
#a#c#ddddddd#cb#
#b#d##ddd##d#cb#
#b#d##ddd##d#bb#
.##ddddddddd###.
..#bdd###ddb#...
..#aabbbbbba#...
...#aaaaaaa#....
...##ccbbcc##...
..#aabbbbbbaa#..`],
];

/** 每次从剩余头像中等概率抽取；下一轮不改变已经分配的实例。 */
export function avatarDeck() {
  const pool = portraits.map((_, i) => i);
  let left = pool.length;
  return () => {
    if (!left) left = pool.length;
    const pick = Math.floor(Math.random() * left);
    const value = pool[pick];
    pool[pick] = pool[--left];
    pool[left] = value;
    return value;
  };
}

/** 颜色相同的水平像素段合成一路径，页面只定义一套图形。 */
export function avatarSymbols() {
  return portraits.map(([palette, rows], i) => {
    const colors = ['#25233d', '#ff8a98', ...palette.split(' ')];
    const paths = colors.map(() => '');
    rows.trim().split('\n').forEach((row, y) => {
      const line = row.length === 8 ? row + [...row].reverse().join('') : row;
      for (const run of line.matchAll(/([#pabcd])\1*/g)) {
        const length = run[0].length;
        paths['#pabcd'.indexOf(run[1])] += `M${run.index} ${y}h${length}v1h-${length}z`;
      }
    });
    return `<symbol id="pixel-${i}" viewBox="0 0 16 16" shape-rendering="crispEdges">` +
      paths.map((path, j) => path ? `<path fill="${colors[j]}" d="${path}"/>` : '').join('') + '</symbol>';
  }).join('');
}

/** 名称由旁边的文本读出，图片仅用于快速辨认。 */
export function avatar(index, size = 24) {
  return `<svg class="pixel-avatar" aria-hidden="true" width="${size}" height="${size}" viewBox="0 0 16 16"><use href="#pixel-${index}"/></svg>`;
}
