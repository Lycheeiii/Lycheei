// ============ 内置资源（图片为真实文件，Vite 负责打包优化） ============
import sprite_chibi from "./assets/sprite-chibi.webp";
import bg_0 from "./assets/bg-0.webp";
import bg_1 from "./assets/bg-1.webp";
import bg_2 from "./assets/bg-2.webp";
import s1 from "./assets/s1.webp";
import s2 from "./assets/s2.webp";
import s3 from "./assets/s3.webp";
import s4 from "./assets/s4.webp";
import s5 from "./assets/s5.webp";
import s6 from "./assets/s6.webp";

export const SPRITE_CHIBI = sprite_chibi;
export const BUILTIN_BGS = [
  { id: "b0", name: "樱花水田", src: bg_0 },
  { id: "b1", name: "桃源之乡", src: bg_1 },
  { id: "b2", name: "翠光之谷", src: bg_2 }
];
export const DEFAULT_SPRITES = [
  { id: "chibi", name: "Q版", src: SPRITE_CHIBI },
  { id: "s1", name: "春日便装", src: s1 },
  { id: "s2", name: "冬日羽绒", src: s2 },
  { id: "s3", name: "灰衣蹲坐", src: s3 },
  { id: "s4", name: "针织开衫", src: s4 },
  { id: "s5", name: "连帽长衣", src: s5 },
  { id: "s6", name: "通勤制服", src: s6 }
];
export function getSpriteSrc(cfg) {
  const s = DEFAULT_SPRITES.find(x => x.id === (cfg.spriteStyle || "chibi")) || DEFAULT_SPRITES[0];
  return s.src;
}
