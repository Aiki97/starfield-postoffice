/**
 * 星穹邮局 · 知名恒星知识库（星光碎片）
 *
 * 数据说明：
 * - ra/dec 为 J2000 赤道坐标（度），用于与 HYG 星表恒星做最近邻匹配
 * - 科学档案基于公开天文数据（距离/光谱/星等均为约数，展示用）
 * - 神话/文化内容为公开民间传说与典籍常识的简述
 * - 中国星宿对应二十八宿与星官体系（东方青龙/北方玄武/西方白虎/南方朱雀）
 *
 * 这是"情绪宇宙"知识层的第一批内容（30 颗），后续可扩展至 88 星座与更多星宿。
 */

export interface StarKnowledge {
  /** J2000 赤经（度） */
  ra: number;
  /** J2000 赤纬（度） */
  dec: number;
  /** 匹配半径（度），默认 0.35 */
  matchRadiusDeg?: number;
  /** 通用中文名 */
  name: string;
  /** 西文名/拜耳名 */
  westernName: string;
  /** 星座中文名 */
  constellation: string;
  /** 星座拉丁名 */
  constellationEn: string;
  /** 视星等（约） */
  magnitude: number;
  /** 距离（光年，约） */
  distanceLy: number;
  /** 光谱型 */
  spectralType: string;
  /** 科学档案 */
  science: string;
  /** 神话传说（部分恒星无强神话关联，可缺省） */
  mythology?: string;
  /** 中国星宿/星官文化 */
  china?: string;
  /** 诗词引用 */
  poem?: string;
  /** 分类标签 */
  categories: string[];
}

export const STAR_KNOWLEDGE: StarKnowledge[] = [
  {
    ra: 101.287, dec: -16.716,
    name: '天狼星', westernName: 'Sirius (α Canis Majoris)',
    constellation: '大犬座', constellationEn: 'Canis Major',
    magnitude: -1.46, distanceLy: 8.6, spectralType: 'A1V',
    science: '全天最亮的恒星，距离我们仅 8.6 光年，质量约为太阳的 2 倍。它正以每秒 7.6 公里的速度靠近太阳系，约 6 万年后将成为更耀眼的"极亮星"。',
    mythology: '希腊神话中是大犬——猎人俄里翁的猎犬化身。古埃及人以天狼星偕日升（与太阳同升）确定新年，创造了精确的"天狼星年"历法，与尼罗河泛滥周期同步。',
    china: '属二十八宿"井宿"星官。苏轼"会挽雕弓如满月，西北望，射天狼"使其成为豪情与强敌的经典意象。',
    poem: '会挽雕弓如满月，西北望，射天狼。——苏轼《江城子·密州出猎》',
    categories: ['science', 'mythology', 'china', 'poem'],
  },
  {
    ra: 95.988, dec: -52.696,
    name: '老人星', westernName: 'Canopus (α Carinae)',
    constellation: '船底座', constellationEn: 'Carina',
    magnitude: -0.74, distanceLy: 310, spectralType: 'A9II',
    science: '全天第二亮星，是一颗亮巨星，表面温度约 7400 K。它的光度约为太阳的 1.4 万倍，是夜空中少数能用肉眼看到的"巨星"。',
    mythology: '古希腊神话中是斯巴达国王墨涅拉俄斯的领航员卡诺普斯；阿拉伯人称之为"南方珍宝"。',
    china: '中国传统星官"南极老人"，即寿星。老人星现于南天，故有"寿比南山"之说——"南山"即老人星所在天区，象征长寿。',
    categories: ['science', 'mythology', 'china'],
  },
  {
    ra: 219.902, dec: -60.834,
    name: '南门二', westernName: 'Alpha Centauri',
    constellation: '半人马座', constellationEn: 'Centaurus',
    magnitude: -0.27, distanceLy: 4.37, spectralType: 'G2V',
    science: '离太阳最近的恒星系统（4.37 光年），由 α Cen A、α Cen B 与比邻星三颗星组成。A 星与太阳同为 G2V 型——是"最近的太阳"；比邻星是目前已知离太阳最近的恒星。',
    mythology: '半人马座源于希腊神话中上半身为人、下半身为马的智慧种族——喀戎，他是多位英雄的老师。',
    china: '属"南门"星官，古人视之为南方的门户；郑和下西洋的航海时代，南门二被用作南天定位的重要参考。',
    categories: ['science', 'mythology', 'china'],
  },
  {
    ra: 213.915, dec: 19.182,
    name: '大角星', westernName: 'Arcturus (α Bootis)',
    constellation: '牧夫座', constellationEn: 'Bootes',
    magnitude: -0.05, distanceLy: 36.7, spectralType: 'K1.5III',
    science: '北天最亮的恒星，一颗橙巨星。它以每秒 122 公里高速穿过银河系，被称为"银河系流浪者"——不同寻常的轨道暗示它可能来自被银河系吞噬的矮星系。',
    mythology: '希腊神话中牧夫是宙斯之子阿尔卡斯，他的母亲卡利斯托被变成大熊（大熊座），牧夫牵着猎犬永远守护着她。',
    china: '属二十八宿"亢宿"。古人以北斗斗柄指向定四季："斗柄东指，天下皆春"——大角星正是春季星空最醒目的标志。',
    categories: ['science', 'mythology', 'china'],
  },
  {
    ra: 279.235, dec: 38.784,
    name: '织女星', westernName: 'Vega (α Lyrae)',
    constellation: '天琴座', constellationEn: 'Lyra',
    magnitude: 0.03, distanceLy: 25, spectralType: 'A0V',
    science: '北半球第二亮星，曾是天文视星等标定的零点星。它拥有尘埃盘，是寻找系外行星的热门目标；约 1.2 万年前它曾是北极星。',
    mythology: '希腊神话中天琴是俄耳甫斯的七弦琴；织女星在西方被称为"七弦琴之星"。',
    china: '织女星官。"迢迢牵牛星，皎皎河汉女"——织女为天帝之女，善织云锦天衣，与牛郎隔银河相望，七月初七鹊桥相会。',
    poem: '纤云弄巧，飞星传恨，银汉迢迢暗度。——秦观《鹊桥仙》',
    categories: ['science', 'mythology', 'china', 'poem'],
  },
  {
    ra: 297.696, dec: 8.868,
    name: '牛郎星', westernName: 'Altair (α Aquilae)',
    constellation: '天鹰座', constellationEn: 'Aquila',
    magnitude: 0.77, distanceLy: 16.7, spectralType: 'A7V',
    science: '距离仅 16.7 光年，是离我们最近的亮星之一。它自转极快——约 9 小时转一圈，被甩成扁球状，赤道半径比极半径大 20%。',
    mythology: '希腊神话中是宙斯的鹰，负责为众神送信与搬运雷电。',
    china: '河鼓二，即牛郎。孤儿牛郎与天帝之女织女相爱，被银河阻隔，唯每年七夕由喜鹊搭桥相会——"两情若是久长时，又岂在朝朝暮暮"。',
    poem: '七夕今宵看碧霄，牵牛织女渡河桥。——林杰《乞巧》',
    categories: ['science', 'mythology', 'china', 'poem'],
  },
  {
    ra: 310.358, dec: 45.28,
    name: '天津四', westernName: 'Deneb (α Cygni)',
    constellation: '天鹅座', constellationEn: 'Cygnus',
    magnitude: 1.25, distanceLy: 2600, spectralType: 'A2Ia',
    science: '肉眼可见的最遥远亮星之一（约 2600 光年）。蓝白超巨星，光度约为太阳的 20 万倍——能如此遥远仍明亮，足见其庞大。',
    mythology: '希腊神话中是天鹅——宙斯接近斯巴达王后勒达时化身的形象；夏季银河中它振翅横跨天际。',
    china: '"天津"星官意为"银河渡口"。天津四与织女、牛郎构成夏季大三角，是夏日星空最醒目的几何标志。',
    categories: ['science', 'mythology', 'china'],
  },
  {
    ra: 247.352, dec: -26.432,
    name: '心宿二', westernName: 'Antares (α Scorpii)',
    constellation: '天蝎座', constellationEn: 'Scorpius',
    magnitude: 1.06, distanceLy: 550, spectralType: 'M1.5Iab',
    science: '红超巨星，直径约为太阳的 700 倍——若置于太阳系中心，将吞没火星轨道。它已走到生命末期，最终将以超新星爆发结束。',
    mythology: '希腊神话中是杀死猎户俄里翁的天蝎；因颜色深红似火星，得名"Antares"（anti-Ares，战神阿瑞斯的对手）。',
    china: '大火星，东方青龙之心。古以大火星定农时："七月流火，九月授衣"——大火西沉即天气转凉，该准备寒衣了。',
    poem: '七月流火，九月授衣。——《诗经·豳风·七月》',
    categories: ['science', 'mythology', 'china', 'poem'],
  },
  {
    ra: 88.793, dec: 7.407,
    name: '参宿四', westernName: 'Betelgeuse (α Orionis)',
    constellation: '猎户座', constellationEn: 'Orion',
    magnitude: 0.5, distanceLy: 550, spectralType: 'M1-2Ia',
    science: '红超巨星，直径约为太阳的 1000 倍。2019-2020 年它显著变暗引发"即将超新星"的世界热议——若爆发，白天也能看见。',
    mythology: '阿拉伯语意为"巨人的腋窝"；它是猎户（希腊猎人俄里翁）的右肩，与参宿七分别标记猎户的肩与足。',
    china: '参宿（西方白虎之末宿）最亮星。"人生不相见，动如参与商"——参（参宿四）与商（心宿二）此出彼没，永不相见，成为离别的千古意象。',
    poem: '人生不相见，动如参与商。——杜甫《赠卫八处士》',
    categories: ['science', 'mythology', 'china', 'poem'],
  },
  {
    ra: 78.634, dec: -8.202,
    name: '参宿七', westernName: 'Rigel (β Orionis)',
    constellation: '猎户座', constellationEn: 'Orion',
    magnitude: 0.13, distanceLy: 860, spectralType: 'B8Ia',
    science: '蓝超巨星，光度约为太阳的 12 万倍，表面温度约 12000 K。猎户座最亮星，也是银河系内最亮的恒星之一。',
    mythology: '阿拉伯语意为"巨人的脚"；猎户的左足。',
    china: '属参宿。参宿共七星（腰带三星 + 肩足四星），是白虎七宿中最著名的星宿。',
    categories: ['science', 'mythology', 'china'],
  },
  {
    ra: 68.98, dec: 16.509,
    name: '毕宿五', westernName: 'Aldebaran (α Tauri)',
    constellation: '金牛座', constellationEn: 'Taurus',
    magnitude: 0.87, distanceLy: 65, spectralType: 'K5III',
    science: '橙巨星，距离 65 光年，亮度约为太阳的 150 倍。它看起来位于昴星团的行进方向，阿拉伯语意为"跟随者"。',
    mythology: '希腊神话中宙斯化身白牛，驮走腓尼基公主欧罗巴——金牛座即这头牛；毕宿五是"金牛之眼"。',
    china: '二十八宿"毕宿"主星。古以毕宿主雨："月离于毕，俾滂沱矣"——月亮靠近毕宿，预示着大雨将至。',
    categories: ['science', 'mythology', 'china'],
  },
  {
    ra: 56.871, dec: 24.105,
    name: '昴宿六', westernName: 'Alcyone (η Tauri)',
    constellation: '昴星团 · 金牛座', constellationEn: 'Pleiades',
    magnitude: 2.87, distanceLy: 440, spectralType: 'B7IIIe',
    science: '昴星团（七姐妹星团）中最亮的恒星。星团距离约 440 光年，年龄约 1 亿年，肉眼可见 6-7 颗星，是离我们最近的疏散星团之一。',
    mythology: '希腊神话中昴星团是阿特拉斯的七个女儿，为躲避猎人俄里翁的追捕，被宙斯升到天上。',
    china: '二十八宿"昴宿"。《尚书·尧典》"日短星昴，以正仲冬"——冬至时昴宿位于正南，古人以此定节气。',
    poem: '嘒彼小星，三五在东。——《诗经·召南·小星》',
    categories: ['science', 'mythology', 'china', 'poem'],
  },
  {
    ra: 37.955, dec: 89.264,
    name: '北极星', westernName: 'Polaris (α Ursae Minoris)',
    constellation: '小熊座', constellationEn: 'Ursa Minor',
    magnitude: 1.98, distanceLy: 433, spectralType: 'F7Ib',
    science: '距北天极仅约 0.7°，是当前的"指极星"。它是三合星系统，主星是造父变星（周期约 4 天），其脉动被用于测量宇宙距离。',
    mythology: '希腊神话中是小熊阿尔卡斯的尾巴尖；因在天空中几乎不动，成为人类航海的永恒坐标。',
    china: '勾陈一，属紫微垣。"为政以德，譬如北辰，居其所而众星共之"——北辰即北极星，是帝星与中心的象征。',
    poem: '譬如北辰，居其所而众星共之。——《论语·为政》',
    categories: ['science', 'mythology', 'china', 'poem'],
  },
  {
    ra: 201.298, dec: -11.161,
    name: '角宿一', westernName: 'Spica (α Virginis)',
    constellation: '室女座', constellationEn: 'Virgo',
    magnitude: 0.98, distanceLy: 250, spectralType: 'B1V',
    science: '蓝白热星，光度约为太阳的 2 万倍。它其实是一对密近双星，两星每 4 天互绕一周。',
    mythology: '希腊神话中室女是丰收女神得墨忒耳，或正义女神阿斯特赖亚——她手中的麦穗就是角宿一。',
    china: '二十八宿之首"角宿"主星，东方青龙之角。古代春分前后观角宿定农时，是全天星官体系的开端。',
    categories: ['science', 'mythology', 'china'],
  },
  {
    ra: 152.093, dec: 11.967,
    name: '轩辕十四', westernName: 'Regulus (α Leonis)',
    constellation: '狮子座', constellationEn: 'Leo',
    magnitude: 1.35, distanceLy: 77.5, spectralType: 'B8IVn',
    science: '狮子座最亮星，自转极快（约 16 小时一圈），赤道半径比极半径大约三分之一，是一颗被"甩扁"的星。',
    mythology: '拉丁语意为"小国王"。波斯古天文学称之为"四方守护者"（皇家之星）之一，象征王权。',
    china: '属"轩辕"星官——传说黄帝（轩辕氏）乘龙升天之处；整个狮子座天区在古星图中都是黄帝的象征。',
    categories: ['science', 'mythology', 'china'],
  },
  {
    ra: 114.825, dec: 5.225,
    name: '南河三', westernName: 'Procyon (α Canis Minoris)',
    constellation: '小犬座', constellationEn: 'Canis Minor',
    magnitude: 0.34, distanceLy: 11.5, spectralType: 'F5IV-V',
    science: '距离仅 11.5 光年，是离我们最近的亮星之一。它与天狼星、参宿四构成著名的"冬季大三角"。',
    mythology: '希腊神话中是小犬——猎人俄里翁的第二只猎犬；希腊语"Procyon"意为"在狗之前"，因为它先于天狼星升起。',
    china: '属"南河"星官，与北河三相对，是井宿附近的一对"河梁"。',
    categories: ['science', 'mythology', 'china'],
  },
  {
    ra: 116.329, dec: 28.026,
    name: '北河三', westernName: 'Pollux (β Geminorum)',
    constellation: '双子座', constellationEn: 'Gemini',
    magnitude: 1.14, distanceLy: 33.8, spectralType: 'K0III',
    science: '双子座最亮星，橙巨星。2006 年确认它拥有系外行星 Pollux b（质量约为木星的 2.3 倍）。',
    mythology: '希腊神话中波吕丢刻斯是宙斯之子（不朽），与凡人兄弟卡斯托尔共享生命——死后化为双子星座，象征永不分离的兄弟情。',
    china: '属"北河"星官，南河三与北河三一南一北，如银河两岸的渡口标记。',
    categories: ['science', 'mythology', 'china'],
  },
  {
    ra: 79.172, dec: 45.998,
    name: '五车二', westernName: 'Capella (α Aurigae)',
    constellation: '御夫座', constellationEn: 'Auriga',
    magnitude: 0.08, distanceLy: 42.9, spectralType: 'G8III+G0III',
    science: '北天第三亮星。它是一对光谱双星：两颗 G 型巨星每 104 天互绕一周，其中一颗的亮度是太阳的 80 倍。',
    mythology: '希腊神话中是母羊阿玛尔忒亚——用羊奶哺育了幼年宙斯，被升上天空永远感激。',
    china: '"五车"星官——天帝的五辆车，停在银河边随时待命。',
    categories: ['science', 'mythology', 'china'],
  },
  {
    ra: 344.413, dec: -29.622,
    name: '北落师门', westernName: 'Fomalhaut (α Piscis Austrini)',
    constellation: '南鱼座', constellationEn: 'Piscis Austrinus',
    magnitude: 1.16, distanceLy: 25.1, spectralType: 'A3V',
    science: '距离 25 光年，拥有著名的尘埃盘。2008 年曾宣布发现系外行星 Fomalhaut b，后确认实为尘埃云——天文发现的经典一课。',
    mythology: '阿拉伯语意为"鱼嘴"。秋季星空南方只有这一颗亮星，被称为"孤独者"。',
    china: '"北落师门"星官——北方的军门（营门），是古代驻军与守御的象征。',
    categories: ['science', 'mythology', 'china'],
  },
  {
    ra: 85.19, dec: -1.943,
    name: '参宿一', westernName: 'Alnitak (ζ Orionis)',
    constellation: '猎户座', constellationEn: 'Orion',
    magnitude: 1.74, distanceLy: 1260, spectralType: 'O9.5Ib',
    science: '猎户腰带三星中最东一颗，O 型超巨星，光度约为太阳的 10 万倍，是银河系中最炽热的恒星之一。',
    china: '参宿腰带三星古称"三星"。《诗经·唐风·绸缪》"三星在天"——婚礼之夜三星当户，喻新婚之喜。',
    poem: '绸缪束薪，三星在天。——《诗经·唐风·绸缪》',
    categories: ['science', 'china', 'poem'],
  },
  {
    ra: 47.042, dec: 40.956,
    name: '大陵五', westernName: 'Algol (β Persei)',
    constellation: '英仙座', constellationEn: 'Perseus',
    magnitude: 2.1, distanceLy: 93, spectralType: 'B8V',
    science: '最著名的食双星：每 2.87 天，暗星遮挡亮星，亮度从 2.1 等周期性降到 3.4 等。1783 年人类确认这一机制，它是变星研究的里程碑。',
    mythology: '阿拉伯语意为"恶魔之首"——珀尔修斯斩下的蛇发女妖美杜莎的头颅，被举在手中。',
    china: '属"大陵"星官（帝王陵墓）。它的周期性变光在古时被视作"积尸之气"的预兆。',
    categories: ['science', 'mythology', 'china'],
  },
  {
    ra: 51.081, dec: 49.861,
    name: '天船三', westernName: 'Mirfak (α Persei)',
    constellation: '英仙座', constellationEn: 'Perseus',
    magnitude: 1.79, distanceLy: 510, spectralType: 'F5Ib',
    science: '英仙座最亮星，黄白超巨星。它位于英仙座 α 星团（Mel 20）中心，周围环绕着数百颗年轻恒星。',
    china: '属"天船"星官——航行于银河之上的船。',
    categories: ['science', 'china'],
  },
  {
    ra: 113.65, dec: 31.888,
    name: '北河二', westernName: 'Castor (α Geminorum)',
    constellation: '双子座', constellationEn: 'Gemini',
    magnitude: 1.58, distanceLy: 51, spectralType: 'A1V+A2V',
    science: '著名的六合星系统：三对双星相互绕转。肉眼看到的一颗"星"，其实是六个太阳。',
    mythology: '卡斯托尔——双子神话中的凡人兄弟，善驯马；与波吕丢刻斯"同生共死"，化为双子座。',
    china: '属"北河"星官。',
    categories: ['science', 'mythology', 'china'],
  },
  {
    ra: 31.793, dec: 23.462,
    name: '娄宿三', westernName: 'Hamal (α Arietis)',
    constellation: '白羊座', constellationEn: 'Aries',
    magnitude: 2.0, distanceLy: 66, spectralType: 'K2III',
    science: '白羊座最亮星，橙巨星。约公元前 1000 年，春分点位于白羊座——它是黄道第一宫的历史标志。',
    mythology: '希腊神话中金羊毛的神羊，驮着王子弗里克索斯逃离，其金羊毛成为伊阿宋与阿尔戈英雄的冒险目标。',
    china: '二十八宿"娄宿"主星（西方白虎第二宿），古以娄宿主"聚众"与祭祀。',
    categories: ['science', 'mythology', 'china'],
  },
  {
    ra: 2.097, dec: 29.091,
    name: '壁宿二', westernName: 'Alpheratz (α Andromedae)',
    constellation: '仙女座', constellationEn: 'Andromeda',
    magnitude: 2.06, distanceLy: 97, spectralType: 'B8IV',
    science: '罕见的"共用星"：它与飞马座大四边形共用同一颗星（古代同属两星座）。现代天文学将其划归仙女座。',
    mythology: '希腊神话中安德洛墨达——被锁在礁石上献给海怪的公主，被珀尔修斯解救。',
    china: '二十八宿"壁宿"主星（北方玄武第七宿），"壁"即墙壁——天宫的墙壁。',
    categories: ['science', 'mythology', 'china'],
  },
  {
    ra: 165.932, dec: 61.751,
    name: '天枢', westernName: 'Dubhe (α Ursae Majoris)',
    constellation: '大熊座', constellationEn: 'Ursa Major',
    magnitude: 1.79, distanceLy: 123, spectralType: 'K0III',
    science: '北斗七星勺头第一星，橙巨星。它与天璇的连线指向北极星，是"指极星"之一，人类观星的第一步。',
    mythology: '希腊神话中大熊是卡利斯托——被赫拉变成熊的仙女，其子阿尔卡斯（牧夫座）永远守护着她。',
    china: '北斗之首！《史记·天官书》："斗为帝车，运于中央，临制四乡。"斗柄指向定四季：东指春、南指夏、西指秋、北指冬。',
    poem: '北斗七星高，哥舒夜带刀。——西鄙人《哥舒歌》',
    categories: ['science', 'mythology', 'china', 'poem'],
  },
  {
    ra: 200.981, dec: 54.925,
    name: '开阳', westernName: 'Mizar (ζ Ursae Majoris)',
    constellation: '大熊座', constellationEn: 'Ursa Major',
    magnitude: 2.23, distanceLy: 83, spectralType: 'A2V',
    science: '著名的目视双星：开阳与旁边的"辅"（Alcor）肉眼可见，中国古人以此测试士兵的视力。实为六合星系统。',
    china: '北斗第六星。开阳旁的小星"辅"——"辅"在古时是辅臣的象征；能看见辅星，表示眼力超群。',
    categories: ['science', 'china'],
  },
  {
    ra: 263.402, dec: -37.104,
    name: '尾宿八', westernName: 'Shaula (λ Scorpii)',
    constellation: '天蝎座', constellationEn: 'Scorpius',
    magnitude: 1.62, distanceLy: 570, spectralType: 'B2IV',
    science: '天蝎尾部的毒刺，蓝白亮星，温度约 25000 K。名字源自阿拉伯语"翘起的尾巴"。',
    china: '二十八宿"尾宿"最亮星。尾宿为东方青龙之尾，主"后妃"与"子孙"之象。',
    categories: ['science', 'china'],
  },
  {
    ra: 83.784, dec: 9.934,
    name: '觜宿一', westernName: 'Meissa (λ Orionis)',
    constellation: '猎户座', constellationEn: 'Orion',
    magnitude: 3.39, distanceLy: 1100, spectralType: 'O8III',
    science: '位于猎户"头部"的 O 型巨星。它是一对双星，周围环绕着暗淡的星云（Sh2-261）。',
    china: '二十八宿"觜宿"主星（白虎第三宿）——觜即鸟嘴/虎口，是参宿之前的"口"。《史记》："参为白虎，觜为虎首。"',
    categories: ['science', 'china'],
  },
  {
    ra: 24.428, dec: -57.237,
    name: '水委一', westernName: 'Achernar (α Eridani)',
    constellation: '波江座', constellationEn: 'Eridanus',
    magnitude: 0.46, distanceLy: 139, spectralType: 'B6Vep',
    science: '自转极快的蓝白星（约 15 小时一圈），是银河系中"最扁"的恒星之一——赤道半径比极半径大 50% 以上。',
    mythology: '希腊神话中波江是太阳神之子法厄同坠落的河；水委一位于河的尽头。',
    china: '属"水委"星官（天河之委，即河尾）。',
    categories: ['science', 'mythology', 'china'],
  },
];

/** 匹配知识：按 J2000 赤道坐标找最近的知识卡（角度距离，度） */
export const matchStarKnowledge = (ra: number, dec: number): StarKnowledge | null => {
  let best: StarKnowledge | null = null;
  let bestDist = Infinity;
  const rad = Math.PI / 180;
  const dec1 = dec * rad;
  for (const k of STAR_KNOWLEDGE) {
    const dec2 = k.dec * rad;
    // 球面余弦公式
    const cosD = Math.sin(dec1) * Math.sin(dec2) + Math.cos(dec1) * Math.cos(dec2) * Math.cos((ra - k.ra) * rad);
    const d = Math.acos(Math.min(1, Math.max(-1, cosD))) / rad;
    const radius = k.matchRadiusDeg ?? 0.35;
    if (d < radius && d < bestDist) {
      bestDist = d;
      best = k;
    }
  }
  return best;
};

/** 匹配精度展示：距离越近说明匹配越准 */
export const matchStarKnowledgeWithDist = (ra: number, dec: number): { knowledge: StarKnowledge; distDeg: number } | null => {
  let best: StarKnowledge | null = null;
  let bestDist = Infinity;
  const rad = Math.PI / 180;
  const dec1 = dec * rad;
  for (const k of STAR_KNOWLEDGE) {
    const dec2 = k.dec * rad;
    const cosD = Math.sin(dec1) * Math.sin(dec2) + Math.cos(dec1) * Math.cos(dec2) * Math.cos((ra - k.ra) * rad);
    const d = Math.acos(Math.min(1, Math.max(-1, cosD))) / rad;
    const radius = k.matchRadiusDeg ?? 0.35;
    if (d < radius && d < bestDist) {
      bestDist = d;
      best = k;
    }
  }
  return best ? { knowledge: best, distDeg: bestDist } : null;
};