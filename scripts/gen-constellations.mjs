/**
 * 生成 src/data/constellations.ts（88 星座连线 + 档案 + 28 星宿）
 *
 * 数据源：ofrohn/d3-celestial（MIT 许可）的 constellations.lines.json / constellations.json
 * 坐标：ra/dec (J2000) → 天球方向向量 → 应用与 HYG 星表相同的归一化参数（stars_meta.json）
 *      （天球半径取 1300 秒差距，保证连线位于星场外围、方向与真实恒星一致）
 * 运行：node scripts/gen-constellations.mjs
 */

import { readFileSync, writeFileSync, existsSync } from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const TMP = path.join(process.env.TEMP || '/tmp', 'starfield-const');
const META_PATH = path.join(__dirname, '..', 'public', 'stars_meta.json');
const OUT_PATH = path.join(__dirname, '..', 'src', 'data', 'constellations.ts');

const LINES = JSON.parse(readFileSync(path.join(TMP, 'const-lines.json'), 'utf-8'));
const NAMES = JSON.parse(readFileSync(path.join(TMP, 'const-names.json'), 'utf-8'));

// 归一化参数（与 convert-csv-to-binary.ts 一致）
let center = [0, 0, 0], scale = 1, diskFlatten = 0.15;
if (existsSync(META_PATH)) {
  const meta = JSON.parse(readFileSync(META_PATH, 'utf-8'));
  center = meta.center || center;
  scale = meta.scale || scale;
  diskFlatten = meta.diskFlatten ?? diskFlatten;
  console.log('归一化参数来自 stars_meta.json:', { center, scale, diskFlatten });
} else {
  console.warn('⚠️ stars_meta.json 不存在，使用默认参数（中心原点，scale=1）');
}
const [cx, cy, cz] = center;

// 天球半径（秒差距）：让星座连线位于星场外围（恒星最远约 1000 单位）
const SKY_RADIUS_PC = 1300;

// ra/dec(度) → 归一化 3D 坐标（方向与 HYG 恒星一致）
const project = (raDeg, decDeg) => {
  const ra = raDeg * Math.PI / 180;
  const dec = decDeg * Math.PI / 180;
  const d = SKY_RADIUS_PC;
  const dirX = Math.cos(dec) * Math.cos(ra);
  const dirY = Math.cos(dec) * Math.sin(ra);
  const dirZ = Math.sin(dec);
  return [
    (d * dirX - cx) * scale,
    (d * dirY - cy) * scale * diskFlatten,
    (d * dirZ - cz) * scale,
  ];
};

// 88 星座简体中文名（覆盖数据源中的繁体）
const ZH = {
  "And": "仙女座",
  "Ant": "唧筒座",
  "Aps": "天燕座",
  "Aql": "天鹰座",
  "Aqr": "宝瓶座",
  "Ara": "天坛座",
  "Ari": "白羊座",
  "Aur": "御夫座",
  "Boo": "牧夫座",
  "Cae": "雕具座",
  "Cam": "鹿豹座",
  "Cap": "摩羯座",
  "Car": "船底座",
  "Cas": "仙后座",
  "Cen": "半人马座",
  "Cep": "仙王座",
  "Cet": "鲸鱼座",
  "Cha": "蝘蜓座",
  "Cir": "圆规座",
  "CMa": "大犬座",
  "CMi": "小犬座",
  "Cnc": "巨蟹座",
  "Col": "天鸽座",
  "Com": "后发座",
  "CrA": "南冕座",
  "CrB": "北冕座",
  "Crt": "巨爵座",
  "Cru": "南十字座",
  "Crv": "乌鸦座",
  "CVn": "猎犬座",
  "Cyg": "天鹅座",
  "Del": "海豚座",
  "Dor": "剑鱼座",
  "Dra": "天龙座",
  "Equ": "小马座",
  "Eri": "波江座",
  "For": "天炉座",
  "Gem": "双子座",
  "Gru": "天鹤座",
  "Her": "武仙座",
  "Hor": "时钟座",
  "Hya": "长蛇座",
  "Hyi": "水蛇座",
  "Ind": "印第安座",
  "Lac": "蝎虎座",
  "Leo": "狮子座",
  "Lep": "天兔座",
  "Lib": "天秤座",
  "LMi": "小狮座",
  "Lup": "豺狼座",
  "Lyn": "天猫座",
  "Lyr": "天琴座",
  "Men": "山案座",
  "Mic": "显微镜座",
  "Mon": "麒麟座",
  "Mus": "苍蝇座",
  "Nor": "矩尺座",
  "Oct": "南极座",
  "Oph": "蛇夫座",
  "Ori": "猎户座",
  "Pav": "孔雀座",
  "Peg": "飞马座",
  "Per": "英仙座",
  "Phe": "凤凰座",
  "Pic": "绘架座",
  "PsA": "南鱼座",
  "Psc": "双鱼座",
  "Pup": "船尾座",
  "Pyx": "罗盘座",
  "Ret": "网罟座",
  "Scl": "玉夫座",
  "Sco": "天蝎座",
  "Sct": "盾牌座",
  "Ser": "巨蛇座",
  "Sex": "六分仪座",
  "Sge": "天箭座",
  "Sgr": "人马座",
  "Tau": "金牛座",
  "Tel": "望远镜座",
  "TrA": "南三角座",
  "Tri": "三角座",
  "Tuc": "杜鹃座",
  "UMa": "大熊座",
  "UMi": "小熊座",
  "Vel": "船帆座",
  "Vir": "室女座",
  "Vol": "飞鱼座",
  "Vul": "狐狸座"
};

// 88 星座神话简介
const MYTH = {
  "And": "被锁在海边献给海怪的埃塞俄比亚公主，珀尔修斯救下她并结为夫妻。",
  "Ant": "18 世纪拉卡伊以\"空气泵\"命名的南天星座，象征科学仪器。",
  "Aps": "以极乐鸟（天堂鸟）命名的南天星座，出自荷兰航海家凯泽与豪特曼。",
  "Aql": "宙斯的鹰，为众神送信；牛郎星（河鼓二）所在。",
  "Aqr": "为众神斟酒的美少年伽倪墨得斯；黄道星座，水瓶纪元由此得名。",
  "Ara": "众神的祭坛——奥林匹斯诸神战胜提坦后在此立坛盟誓。",
  "Ari": "金羊毛的神羊，驮着王子逃离，其金羊毛成为阿尔戈英雄的冒险目标。",
  "Aur": "雅典国王厄里克托尼俄斯，传说发明了四马战车；五车二所在。",
  "Boo": "宙斯之子阿尔卡斯，永远守护着被变成熊的母亲（大熊座）。",
  "Cae": "拉卡伊以雕刻家的凿子命名的南天小星座。",
  "Cam": "以长颈鹿命名（源自阿拉伯语\"骆驼+豹\"的合称）。",
  "Cap": "牧神潘化为半羊半鱼的形态跃入水中；黄道星座，摩羯纪元由此得名。",
  "Car": "阿尔戈英雄之船\"阿尔戈号\"的船身部分。",
  "Cas": "埃塞俄比亚王后卡西俄珀亚，因夸耀女儿美貌触怒海神被罚坐天椅。",
  "Cen": "半人马智者喀戎——希腊神话中众多英雄的老师。",
  "Cep": "埃塞俄比亚国王刻甫斯，卡西俄珀亚的丈夫。",
  "Cet": "海怪刻托，被珀尔修斯用美杜莎的头颅石化。",
  "Cha": "以变色龙命名的南天星座。",
  "Cir": "拉卡伊以绘图圆规命名的南天小星座。",
  "CMa": "猎人俄里翁的猎犬；全天最亮的天狼星所在。",
  "CMi": "第二只猎犬；南河三（冬季大三角之一）所在。",
  "Cnc": "赫拉派去夹赫拉克勒斯脚的大蟹，被踩死后升上天空。",
  "Col": "诺亚方舟放出的鸽子，衔回橄榄枝。",
  "Com": "埃及王后贝勒尼基为祈祷丈夫平安归来剪下的秀发。",
  "CrA": "南天的\"小皇冠\"。",
  "CrB": "阿里阿德涅的皇冠——酒神狄俄尼索斯赠予她的礼物。",
  "Crt": "阿波罗的酒杯。",
  "Cru": "最小的星座，南半球航海最重要的导航十字。",
  "Crv": "阿波罗派去取水的乌鸦，因偷懒说谎被罚永远口渴。",
  "CVn": "牧夫牵着的两只猎犬。",
  "Cyg": "宙斯化身的白天鹅；天津四（夏季大三角）所在。",
  "Del": "救起诗人阿里翁的海豚，被阿波罗升上天空。",
  "Dor": "以剑鱼（旗鱼）命名的南天星座。",
  "Dra": "看守金苹果园的百首巨龙拉冬。",
  "Equ": "小马驹——马神之子。",
  "Eri": "法厄同坠落的河流；水委一所在。",
  "For": "拉卡伊以化学加热炉命名的星座。",
  "Gem": "双子兄弟卡斯托尔与波吕丢刻斯，象征不离不弃的兄弟情。",
  "Gru": "以鹤命名的南天星座。",
  "Her": "大力神赫拉克勒斯，以跪姿完成十二功绩的永恒形象。",
  "Hor": "拉卡伊以摆钟命名的星座。",
  "Hya": "赫拉派去对付赫拉克勒斯的大蛇；全天最大的星座。",
  "Hyi": "以水蛇命名的南天小星座。",
  "Ind": "以美洲原住民命名的南天星座。",
  "Lac": "赫维留以蜥蜴命名的星座。",
  "Leo": "尼米亚猛狮，被赫拉克勒斯徒手扼杀；轩辕十四所在。",
  "Lep": "猎户脚下的野兔。",
  "Lib": "正义女神的天平——秋分点所在（古时）。",
  "LMi": "赫维留以小狮子命名的星座。",
  "Lup": "被半人马刺穿长矛的野兽。",
  "Lyn": "赫维留说\"需要山猫般的视力才能看清它\"——以山猫命名。",
  "Lyr": "俄耳甫斯的七弦琴；织女星所在。",
  "Men": "拉卡伊以南非桌山命名的星座。",
  "Mic": "拉卡伊以显微镜命名的星座。",
  "Mon": "以独角兽命名的星座（冬季银河中的神秘生物）。",
  "Mus": "以苍蝇命名的南天小星座。",
  "Nor": "拉卡伊以木匠矩尺命名的星座。",
  "Oct": "含南天极的星座，\"南极圈之座\"。",
  "Oph": "医神阿斯克勒庇俄斯，手持巨蛇象征医术。",
  "Ori": "猎人俄里翁，与天蝎永不相见；参宿四与参宿七所在。",
  "Pav": "赫拉的神鸟孔雀，尾羽上满是\"眼睛\"。",
  "Peg": "从美杜莎血中跃出的飞马珀伽索斯。",
  "Per": "英雄珀尔修斯，手持美杜莎之首；大陵五所在。",
  "Phe": "不死鸟凤凰，五百年自焚重生。",
  "Pic": "拉卡伊以画架命名的星座。",
  "PsA": "南天之鱼；孤独的北落师门所在。",
  "Psc": "爱与美之神阿佛洛狄忒与儿子厄洛斯化身的双鱼。",
  "Pup": "阿尔戈号的船尾。",
  "Pyx": "阿尔戈号的罗盘。",
  "Ret": "拉卡伊以网罟（测量仪器）命名的星座。",
  "Scl": "拉卡伊以雕塑家工作室命名的星座。",
  "Sco": "杀死猎户俄里翁的天蝎；心宿二所在。",
  "Sct": "赫维留以国王索别斯基的盾牌命名。",
  "Ser": "医神手中的蛇——唯一被分成两段（头与尾）的星座。",
  "Sex": "赫维留以六分仪命名的星座。",
  "Sge": "射向啄食普罗米修斯之鹰的箭（一说丘比特之箭）。",
  "Sgr": "张弓搭箭的半人马射手；银河系中心方向所在。",
  "Tau": "宙斯化身的白牛；毕宿五与昴星团所在。",
  "Tel": "拉卡伊以望远镜命名的星座。",
  "TrA": "南天的三角形，航海者定位南天极的辅助。",
  "Tri": "三角形——西西里岛的象征。",
  "Tuc": "以犀鸟（toucan）命名的南天星座。",
  "UMa": "被赫拉变成熊的仙女卡利斯托；北斗七星所在。",
  "UMi": "卡利斯托之子阿尔卡斯化身的小熊；北极星所在。",
  "Vel": "阿尔戈号的船帆。",
  "Vir": "丰收女神得墨忒耳（或正义女神）；角宿一所在。",
  "Vol": "以飞鱼命名的南天小星座。",
  "Vul": "赫维留以狐狸命名的星座。"
};

// 生成
const out = [];
out.push('/**');
out.push(' * 星穹邮局 · 88 星座连线与档案（自动生成，勿手改）');
out.push(' * 数据源：ofrohn/d3-celestial（MIT）；坐标已投影到与 HYG 星表一致的 3D 空间');
out.push(' * 重新生成：node scripts/gen-constellations.mjs');
out.push(' */');
out.push('');
out.push('export interface Constellation3D {');
out.push('  /** IAU 缩写 */');
out.push('  id: string;');
out.push('  nameZh: string;');
out.push('  nameEn: string;');
out.push('  /** 面积排名（1=最大） */');
out.push('  rank: number;');
out.push('  /** 神话/命名由来 */');
out.push('  mythology: string;');
out.push('  /** 连线（每段为 3D 点列，与恒星同一坐标空间） */');
out.push('  lines: [number, number, number][][];');
out.push('}');
out.push('');
out.push('export const CONSTELLATIONS: Constellation3D[] = [');

const nameById = {};
for (const f of NAMES.features) {
  nameById[f.id] = {
    en: f.properties.name,
    rank: f.properties.rank,
  };
}

// 合并重复 id 的连线（如 Ser 巨蛇座被分为头/尾两段 feature）
const merged = {};
for (const f of LINES.features) {
  const id = f.id;
  if (!merged[id]) merged[id] = [];
  for (const seg of f.geometry.coordinates) {
    merged[id].push(seg.map(([ra, dec]) => project(ra, dec)));
  }
}

for (const [id, lines3D] of Object.entries(merged)) {
  const info = nameById[id] || { en: id, rank: 999 };
  out.push('  {');
  out.push(`    id: '${id}',`);
  out.push(`    nameZh: '${ZH[id] || id}',`);
  out.push(`    nameEn: '${info.en}',`);
  out.push(`    rank: ${info.rank},`);
  out.push(`    mythology: '${(MYTH[id] || '').replace(/'/g, "\\'")}',`);
  out.push('    lines: ' + JSON.stringify(lines3D.map((seg) => seg.map((p) => p.map((v) => Math.round(v * 100) / 100)))),
  );
  out.push('  },');
}
out.push('];');
out.push('');
out.push('/** 按缩写取星座 */');
out.push('export const constellationById = (id: string): Constellation3D | undefined =>');
out.push('  CONSTELLATIONS.find((c) => c.id === id);');
out.push('');
out.push('// ============================================================');
out.push('// 中国二十八宿（东方青龙 / 北方玄武 / 西方白虎 / 南方朱雀）');
out.push('// ============================================================');
out.push('');
out.push('export type MansionDirection = "东方青龙" | "北方玄武" | "西方白虎" | "南方朱雀";');
out.push('');
out.push('export interface StarMansion {');
out.push('  name: string;');
out.push('  direction: MansionDirection;');
out.push('  /** 1-7 在四象内的序号（28 宿总序号 = (directionIndex*7 + ordinal)） */');
out.push('  ordinal: number;');
out.push('  meaning: string;');
out.push('  description: string;');
out.push('}');
out.push('');
out.push('export const STAR_MANSIONS: StarMansion[] = [');
for (const m of [
  {
    "name": "角",
    "direction": "东方青龙",
    "ordinal": 1,
    "meaning": "龙角",
    "description": "二十八宿之首，主星角宿一（室女座α）。春分前后现于东方，象征万物复苏之始。"
  },
  {
    "name": "亢",
    "direction": "东方青龙",
    "ordinal": 2,
    "meaning": "龙颈",
    "description": "亢宿主星亢宿一（室女座κ），龙之脖颈，象征昂扬与锋芒。"
  },
  {
    "name": "氐",
    "direction": "东方青龙",
    "ordinal": 3,
    "meaning": "龙足",
    "description": "氐宿（天秤座一带），龙之足与根基，主土功。"
  },
  {
    "name": "房",
    "direction": "东方青龙",
    "ordinal": 4,
    "meaning": "龙腹 · 天驷",
    "description": "房宿为天驷（四匹御马），主车马与道路。"
  },
  {
    "name": "心",
    "direction": "东方青龙",
    "ordinal": 5,
    "meaning": "龙心 · 大火",
    "description": "主星心宿二（天蝎座α），即\"大火星\"。\"七月流火\"之\"火\"即此。"
  },
  {
    "name": "尾",
    "direction": "东方青龙",
    "ordinal": 6,
    "meaning": "龙尾",
    "description": "主星尾宿八（天蝎座λ），龙之尾，主后妃与子孙。"
  },
  {
    "name": "箕",
    "direction": "东方青龙",
    "ordinal": 7,
    "meaning": "簸箕 · 主风",
    "description": "箕宿（人马座一带），形如簸箕，《尚书》以箕宿主风。"
  },
  {
    "name": "斗",
    "direction": "北方玄武",
    "ordinal": 8,
    "meaning": "南斗 · 天庙",
    "description": "南斗六星（人马座），与北斗相对，主爵禄与寿命，\"南斗注生\"之说。"
  },
  {
    "name": "牛",
    "direction": "北方玄武",
    "ordinal": 9,
    "meaning": "牵牛 · 主牛马",
    "description": "牛宿（摩羯座一带），主牛马与祭祀之牺牲。（注意：非河鼓牛郎星）"
  },
  {
    "name": "女",
    "direction": "北方玄武",
    "ordinal": 10,
    "meaning": "织女 · 主女工",
    "description": "女宿（宝瓶座一带），主织作与婚嫁。（注意：非天琴织女星）"
  },
  {
    "name": "虚",
    "direction": "北方玄武",
    "ordinal": 11,
    "meaning": "空虚 · 主祭祀",
    "description": "虚宿（宝瓶座/小马座），居北方之中，古以冬至点所在，主死丧与祭祀。"
  },
  {
    "name": "危",
    "direction": "北方玄武",
    "ordinal": 12,
    "meaning": "危楼 · 屋脊",
    "description": "危宿（宝瓶座/飞马座），如高耸的屋脊，主高险之事。"
  },
  {
    "name": "室",
    "direction": "北方玄武",
    "ordinal": 13,
    "meaning": "营室 · 建房",
    "description": "营室二星（飞马座αβ），古以\"定之方中\"（《诗经》）观营室定建房之时。"
  },
  {
    "name": "壁",
    "direction": "北方玄武",
    "ordinal": 14,
    "meaning": "墙壁 · 图书",
    "description": "壁宿（飞马座γ/仙女座α），天宫之壁，主图书文籍。"
  },
  {
    "name": "奎",
    "direction": "西方白虎",
    "ordinal": 15,
    "meaning": "虎尾 · 封豕",
    "description": "奎宿十六星（仙女座），如大猪（封豕），亦为白虎之尾。"
  },
  {
    "name": "娄",
    "direction": "西方白虎",
    "ordinal": 16,
    "meaning": "聚众 · 祭祀",
    "description": "主星娄宿三（白羊座α），主聚众与田猎祭祀。"
  },
  {
    "name": "胃",
    "direction": "西方白虎",
    "ordinal": 17,
    "meaning": "胃府 · 仓廪",
    "description": "胃宿（白羊座），天之仓廪，主五谷收藏。"
  },
  {
    "name": "昴",
    "direction": "西方白虎",
    "ordinal": 18,
    "meaning": "旄头 · 昴星团",
    "description": "昴宿即昴星团（金牛座），《尚书》\"日短星昴，以正仲冬\"定冬至。"
  },
  {
    "name": "毕",
    "direction": "西方白虎",
    "ordinal": 19,
    "meaning": "毕网 · 主雨",
    "description": "主星毕宿五（金牛座α），如捕鸟之网，《诗经》\"月离于毕，俾滂沱矣\"。"
  },
  {
    "name": "觜",
    "direction": "西方白虎",
    "ordinal": 20,
    "meaning": "虎口 · 鸟喙",
    "description": "觜宿（猎户座λ），《史记》\"参为白虎，觜为虎首\"，虎口之象。"
  },
  {
    "name": "参",
    "direction": "西方白虎",
    "ordinal": 21,
    "meaning": "虎身 · 三星",
    "description": "参宿（猎户座），腰带三星即\"三星在天\"（《诗经》）；参宿四、参宿七所在。"
  },
  {
    "name": "井",
    "direction": "南方朱雀",
    "ordinal": 22,
    "meaning": "东井 · 主水",
    "description": "井宿八星（双子座），如井之形，主水事，天狼星亦属井宿星官。"
  },
  {
    "name": "鬼",
    "direction": "南方朱雀",
    "ordinal": 23,
    "meaning": "舆鬼 · 鬼神",
    "description": "鬼宿（巨蟹座），中有\"积尸气\"星团，主鬼神祠祀。"
  },
  {
    "name": "柳",
    "direction": "南方朱雀",
    "ordinal": 24,
    "meaning": "鸟喙",
    "description": "柳宿（长蛇座），朱雀之嘴（喙），主草木。"
  },
  {
    "name": "星",
    "direction": "南方朱雀",
    "ordinal": 25,
    "meaning": "鸟颈 · 七星",
    "description": "星宿七星（长蛇座α），朱雀之颈，主衣裳文绣。"
  },
  {
    "name": "张",
    "direction": "南方朱雀",
    "ordinal": 26,
    "meaning": "鸟嗉 · 张开",
    "description": "张宿（长蛇座），朱雀之嗉囊，主宾客与宴享。"
  },
  {
    "name": "翼",
    "direction": "南方朱雀",
    "ordinal": 27,
    "meaning": "鸟翼",
    "description": "翼宿（巨爵座/长蛇座），朱雀之翼，主远行。"
  },
  {
    "name": "轸",
    "direction": "南方朱雀",
    "ordinal": 28,
    "meaning": "车 · 鸟尾",
    "description": "轸宿（乌鸦座），朱雀之尾与车，主车驾与死亡之礼。"
  }
]) {
  out.push(`  { name: '${m.name}', direction: '${m.direction}', ordinal: ${m.ordinal}, meaning: '${m.meaning}', description: '${m.description.replace(/'/g, "\\'")}' },`);
}
out.push('];');

writeFileSync(OUT_PATH, out.join('\n'), 'utf-8');
console.log('✅ 已生成:', OUT_PATH);
console.log('   星座数:', LINES.features.length, '| 星宿数: 28');