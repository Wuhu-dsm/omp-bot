/** 已确认原画：16 × 16 像素；对称图案只存左半，色块路径在模块加载时合并。 */
import { UserRound } from 'lucide-react';

const portraits = [
  ['#ff903c #d7562a #ffcb64 #fff1cf', '.#...... .##..... .#a##... .#abc### .#bbaacc .#baaaca .#aaacaa #aaddaaa #ab##aaa #da##aad .#dadddd ..#ddd## ...#ddd# ....#ddd .....###'],
  ['#61d68e #299d79 #baf38d #fff3c7', '........ ..####.. .#ccca## .#caaaaa .#a##aac .#a##aaa #caaaaaa #aaaabbb #appaaab #baadddd .#bddddd .#bbdddd ..##bbdd ....####'],
  ['#fff8fa #b9b6e8 #f99cae #ffccd4', '..##.... .#aa#... .#acb#.. .#adc#.. .#adc#.. .#aab### ..#aaaaa .#aaaaaa .#aaaaaa #aaa##aa #aaa##aa #addaaac #baaaaa# .#baaaaa ..#bbbbb ...#####'],
  ['#fff9ec #c4d4e1 #414065 #727399', '........ ..###... .#dcc### #cc#baaa #c#baaaa ##baaaaa .#aaccaa #bac##ca #acc##ca #accdcaa #bpaabb# .#baaaab ..#baaaa ...#bbbb ....####'],
  ['#4186e8 #3051a9 #ffb542 #f0fcff', '.....### ...##aaa ..#aaaaa .#aaabba .#aadddb .#addddd .#add##d .#add##d .#adddcc .#abdddc #baddddd #baddddd ##bbdddd ..##aaaa ..#cc### ...##...'],
  ['#ffb940 #d76c24 #76423f #ffefcb', '.###.... .#aa#### #abbaaac #abacaac .#aaaaac .#ccaaaa #aaaaaaa #ccaa#aa #aaaa#aa #caddddc .#adddd# .#bdddda ..#baddd ...#bbba ....####'],
  ['#ac89ed #6554ac #ffcb4f #fff5de', '.#...... .##....# .#a####a .#baaaaa .#bbaaab .#adddda #add##dd #bdd##dd #baaddac .#bbbacc .#babbbc ..#aaabb ...#abbb ....####'],
  ['#ff91ac #c04986 #ffd2df #fff1e0', '........ ........ .##..... .#a#..## #.#b##cc #a##acca .#b#accc #.##acc# #a#accd# .#b#cpcc #b##accb ##..#acc ....#aaa .....###'],
  ['#9660e8 #50389b #59e4ea #ffcdab', '......####...... ....##aaaa##.... ...#aaaaaaab#... ..#aaabaaaabb#.. ..#aabdaabbab#.. .#aabddabdddab#. .#abdddbddddd##. .##dd##ddd##dd#. #c#dd##ddd##d#c# #c#dpdddddddp#c# #b#dddd##dddd#b# .##bddddddddb##. ..#bb#dddd#bb#.. ...##b####b##... ....#acbbca#.... ...#bbccccbb#...'],
  ['#edf6ff #7588b4 #49dcec #bd805a', '.....######..... ...##aaaaaa##... ..#aaaaaaaaba#.. .#aaa######bab#. .#aa#cccccc#bb#. .#a#cc######ab#. #a#cc#dddddd#bb# #a#c#ddddddd#cb# #b#d##ddd##d#cb# #b#d##ddd##d#bb# .##ddddddddd###. ..#bdd###ddb#... ..#aabbbbbba#... ...#aaaaaaa#.... ...##ccbbcc##... ..#aabbbbbbaa#..'],
].map(([palette, pixels]) => {
  const colors = ['#25233d', '#ff8a98', ...palette.split(' ')];
  const paths = colors.map(() => '');
  pixels.split(' ').forEach((pixels, y) => {
    const row = pixels.length === 8 ? pixels + [...pixels].reverse().join('') : pixels;
    for (const run of row.matchAll(/([#pabcd])\1*/g)) {
      const length = run[0].length;
      paths['#pabcd'.indexOf(run[1])] += `M${run.index} ${y}h${length}v1h-${length}z`;
    }
  });
  return paths.map((path, i) => path && <path key={i} fill={colors[i]} d={path} />);
});

import { SA_AVATAR } from './styles';

/** 名称由相邻文本说明，头像仅用于快速辨认；设置和运行态共享画稿，不共享分配规则。 */
export function AgentAvatar({ avatar, size = 24, active = false }: {
  /** 实例分配或定义身份对应的序号。 */ avatar?: number;
  /** 显示尺寸。 */ size?: number;
  /** 对应实例是否正在活跃运行，用于展示像素运行动效。 */ active?: boolean;
}) {
  const paths = avatar === undefined ? undefined : portraits[avatar];
  const running = active ? 'true' : undefined;
  if (!paths) return <UserRound className={SA_AVATAR} data-avatar-running={running} aria-hidden="true" size={size} />;
  return <svg className={SA_AVATAR} data-subagent-avatar={avatar} data-avatar-running={running} aria-hidden="true" width={size} height={size}
    viewBox="0 0 16 16" shapeRendering="crispEdges">{paths}</svg>;
}
