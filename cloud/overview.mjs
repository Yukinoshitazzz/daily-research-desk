/**
 * 全览分组的板块清单（参考小红书笔记第二页的 77 个主要行业/主题）。
 *
 * 只固定“板块名称”和分类；分数每次按估值数据动态重算。
 * 数据来源有三类：
 *   - em：东方财富二级行业估值分位，按所列行业等权聚合；金融/周期等按我们的规则看 PB，其余看 PE。
 *   - tech：复用下方「科技与AI」组已有的中证主题 PE 近5年分位。
 *   - danjuan：复用蛋卷基金已有的指数 PB 分位（酒、医疗、券商、银行、军工、环保、煤炭、房地产、新能源车）。
 */
export const OVERVIEW_GROUP = {
  key: 'overview',
  title: '一、全览',
  short: '全览',
  overview: true,
  note:
    '参考第二页的 77 个主要板块，分数全部按我们的估值温度，不采用原帖情绪分；<30% 机会区，30–70% 估值适中，>70% 偏高区。' +
    '一级/大部分细分由东财二级行业等权聚合（金融/周期及酒、医疗、军工、环保用 PB，其余按 PE）；软件、半导体、银行、券商、酒、医疗、军工、环保、煤炭、房地产等少量沿用下方已有指数。' +
    '主题优先复用现有中证主题，其余用对应东财行业代理，带 * 为额外代理。' +
    '东财行业为历史分位，中证主题为近5年 PE；按估值温度从低到高排序。',
}

export const OVERVIEW_SECTIONS = [
  {
    title: '一级行业',
    items: [
      { label: '主要消费', kind: 'em', metric: 'pe', industries: ['食品加工', '白酒Ⅱ', '非白酒', '饮料乳品', '休闲食品', '调味发酵品Ⅱ', '农产品加工', '种植业', '养殖业', '渔业', '饲料', '动物保健Ⅱ', '农业综合Ⅱ', '林业Ⅱ'] },
      { label: '能源', kind: 'em', metric: 'pb', industries: ['煤炭开采', '焦炭Ⅱ', '油气开采Ⅱ', '炼化及贸易', '油服工程'] },
      { label: '可选消费', kind: 'em', metric: 'pe', industries: ['乘用车', '商用车', '汽车零部件', '汽车服务', '摩托车及其他', '白色家电', '黑色家电', '小家电', '厨卫电器', '家电零部件Ⅱ', '照明设备Ⅱ', '其他家电Ⅱ', '家居用品', '文娱用品', '一般零售', '专业连锁Ⅱ', '互联网电商', '旅游及景区', '酒店餐饮', '旅游零售Ⅱ', '教育', '专业服务', '体育Ⅱ', '医疗美容'] },
      { label: '医药卫生', kind: 'em', metric: 'pe', industries: ['化学制药', '中药Ⅱ', '生物制品', '医药商业', '医疗器械', '医疗服务'] },
      { label: '原材料', kind: 'em', metric: 'pb', industries: ['工业金属', '贵金属', '小金属', '能源金属', '金属新材料', '普钢', '特钢Ⅱ', '冶钢原料', '化学原料', '化学制品', '化学纤维', '塑料', '橡胶', '农化制品', '非金属材料Ⅱ', '水泥', '玻璃玻纤', '装修建材'] },
      { label: '公用事业', kind: 'em', metric: 'pe', industries: ['电力', '燃气Ⅱ'] },
      { label: '工业', kind: 'em', metric: 'pb', industries: ['通用设备', '专用设备', '自动化设备', '工程机械', '轨交设备Ⅱ', '航天装备Ⅱ', '航空装备Ⅱ', '地面兵装Ⅱ', '航海装备Ⅱ', '军工电子Ⅱ', '电机Ⅱ', '其他电源设备Ⅱ', '电网设备', '光伏设备', '风电设备', '电池', '铁路公路', '航空机场', '航运港口', '物流', '基础建设', '专业工程', '房屋建设Ⅱ', '装修装饰Ⅱ'] },
      { label: '信息技术', kind: 'em', metric: 'pe', industries: ['软件开发', '计算机设备', '半导体', '消费电子', '光学光电子', '元件', '其他电子Ⅱ', '电子化学品Ⅱ'] },
      { label: '金融地产', kind: 'em', metric: 'pb', industries: ['银行Ⅱ', '证券Ⅱ', '保险Ⅱ', '多元金融', '房地产开发', '房地产服务'] },
      { label: '通信服务', kind: 'em', metric: 'pe', industries: ['通信服务', '通信设备', '游戏Ⅱ', '广告营销', '数字媒体', '出版', '电视广播Ⅱ', '影视院线'] },
    ],
  },
  {
    title: '细分行业',
    items: [
      { label: '软件', kind: 'tech', code: '930601', metric: 'pe' },
      { label: '医疗器械', kind: 'em', metric: 'pe', industries: ['医疗器械'] },
      { label: '食品饮料', kind: 'em', metric: 'pe', industries: ['食品加工', '白酒Ⅱ', '非白酒', '饮料乳品', '休闲食品', '调味发酵品Ⅱ'] },
      { label: '养殖', kind: 'em', metric: 'pb', industries: ['养殖业'] },
      { label: '工程机械', kind: 'em', metric: 'pb', industries: ['工程机械'] },
      { label: '计算机', kind: 'em', metric: 'pe', industries: ['计算机设备'] },
      { label: '中药', kind: 'em', metric: 'pe', industries: ['中药Ⅱ'] },
      { label: '酒', kind: 'danjuan', code: 'SZ399997', metric: 'pb' },
      { label: '汽车', kind: 'em', metric: 'pb', industries: ['乘用车', '商用车', '汽车零部件', '汽车服务', '摩托车及其他'] },
      { label: '农业', kind: 'em', metric: 'pb', industries: ['种植业', '养殖业', '渔业', '饲料', '动物保健Ⅱ', '农业综合Ⅱ', '林业Ⅱ', '农产品加工'] },
      { label: '建材', kind: 'em', metric: 'pb', industries: ['水泥', '玻璃玻纤', '装修建材', '非金属材料Ⅱ'] },
      { label: '消费服务', kind: 'em', metric: 'pe', industries: ['旅游及景区', '酒店餐饮', '教育', '专业服务', '体育Ⅱ', '医疗美容', '旅游零售Ⅱ'] },
      { label: '医疗', kind: 'danjuan', code: 'SZ399989', metric: 'pb' },
      { label: '非银金融', kind: 'em', metric: 'pb', industries: ['证券Ⅱ', '保险Ⅱ', '多元金融'] },
      { label: '券商', kind: 'danjuan', code: 'SZ399975', metric: 'pb' },
      { label: '传媒', kind: 'em', metric: 'pe', industries: ['影视院线', '广告营销', '数字媒体', '出版', '电视广播Ⅱ', '游戏Ⅱ'] },
      { label: '电网设备', kind: 'em', metric: 'pb', industries: ['电网设备'] },
      { label: '银行', kind: 'danjuan', code: 'SZ399986', metric: 'pb' },
      { label: '旅游', kind: 'em', metric: 'pe', industries: ['旅游及景区', '酒店餐饮', '旅游零售Ⅱ'] },
      { label: '游戏', kind: 'em', metric: 'pe', industries: ['游戏Ⅱ'] },
      { label: '石油石化', kind: 'em', metric: 'pb', industries: ['油气开采Ⅱ', '炼化及贸易', '油服工程'] },
      { label: '有色', kind: 'em', metric: 'pb', industries: ['工业金属', '贵金属', '小金属', '能源金属', '金属新材料'] },
      { label: '机械设备', kind: 'em', metric: 'pb', industries: ['通用设备', '专用设备', '自动化设备', '工程机械', '轨交设备Ⅱ'] },
      { label: '生物医药', kind: 'em', metric: 'pe', industries: ['生物制品', '化学制药', '中药Ⅱ', '医药商业'] },
      { label: '军工', kind: 'danjuan', code: 'SZ399967', metric: 'pb' },
      { label: '钢铁', kind: 'em', metric: 'pb', industries: ['普钢', '特钢Ⅱ', '冶钢原料'] },
      { label: '家电', kind: 'em', metric: 'pe', industries: ['白色家电', '黑色家电', '小家电', '厨卫电器', '家电零部件Ⅱ', '照明设备Ⅱ', '其他家电Ⅱ'] },
      { label: '保险', kind: 'em', metric: 'pb', industries: ['保险Ⅱ'] },
      { label: '半导体', kind: 'tech', code: 'H30184', metric: 'pe' },
      { label: '环保', kind: 'danjuan', code: 'SH000827', metric: 'pb' },
      { label: '基础化工', kind: 'em', metric: 'pb', industries: ['化学原料', '化学制品', '化学纤维', '塑料', '橡胶', '农化制品', '非金属材料Ⅱ'] },
      { label: '船舶制造', kind: 'em', metric: 'pb', industries: ['航海装备Ⅱ'] },
      { label: '电子', kind: 'em', metric: 'pe', industries: ['消费电子', '光学光电子', '元件', '其他电子Ⅱ', '电子化学品Ⅱ'] },
      { label: '黄金', kind: 'em', metric: 'pb', industries: ['贵金属'] },
      { label: '电力', kind: 'em', metric: 'pe', industries: ['电力'] },
      { label: '煤炭', kind: 'danjuan', code: 'SZ399998', metric: 'pb' },
      { label: '基建', kind: 'em', metric: 'pb', industries: ['基础建设', '专业工程', '房屋建设Ⅱ', '装修装饰Ⅱ'] },
      { label: '医疗服务', kind: 'em', metric: 'pe', industries: ['医疗服务'] },
      { label: '通信设备', kind: 'em', metric: 'pe', industries: ['通信设备'] },
      { label: '交通运输', kind: 'em', metric: 'pb', industries: ['铁路公路', '航空机场', '航运港口'] },
      { label: '物流', kind: 'em', metric: 'pb', industries: ['物流'] },
      { label: '房地产', kind: 'danjuan', code: 'SZ399393', metric: 'pb' },
    ],
  },
  {
    title: '主题赛道',
    items: [
      { label: '金融科技', kind: 'em', metric: 'pe', industries: ['软件开发', 'IT服务Ⅱ', '计算机设备'] },
      { label: '大数据', kind: 'em', metric: 'pe', industries: ['软件开发', 'IT服务Ⅱ', '计算机设备'] },
      { label: '机器人', kind: 'tech', code: 'H30590', metric: 'pe' },
      { label: '信息安全', kind: 'em', metric: 'pe', industries: ['软件开发', 'IT服务Ⅱ'] },
      { label: '航空航天', kind: 'em', metric: 'pe', industries: ['航天装备Ⅱ', '航空装备Ⅱ', '军工电子Ⅱ'] },
      { label: '稀土', kind: 'em', metric: 'pb', industries: ['小金属', '金属新材料'] },
      { label: '智能汽车', kind: 'em', metric: 'pb', industries: ['汽车零部件', '乘用车', '商用车'] },
      { label: '云计算', kind: 'tech', code: '930851', metric: 'pe' },
      { label: '光伏', kind: 'em', metric: 'pb', industries: ['光伏设备'] },
      { label: '商业航天', kind: 'em', metric: 'pe', industries: ['航天装备Ⅱ', '航空装备Ⅱ'] },
      { label: '数字经济', kind: 'em', metric: 'pe', industries: ['软件开发', 'IT服务Ⅱ', '通信设备'] },
      { label: '存储芯片', kind: 'em', metric: 'pe', industries: ['半导体'], proxy: '半导体' },
      { label: '创新药', kind: 'em', metric: 'pe', industries: ['化学制药', '生物制品'] },
      { label: '绿色电力', kind: 'em', metric: 'pe', industries: ['电力'] },
      { label: '新能源车', kind: 'danjuan', code: 'SZ399417', metric: 'pb' },
      { label: '消费电子', kind: 'em', metric: 'pe', industries: ['消费电子'] },
      { label: '储能', kind: 'em', metric: 'pb', industries: ['电池', '电网设备', '光伏设备'] },
      { label: '工业母机', kind: 'em', metric: 'pb', industries: ['通用设备', '专用设备'] },
      { label: '人工智能', kind: 'tech', code: '930713', metric: 'pe' },
      { label: 'PCB', kind: 'em', metric: 'pe', industries: ['元件'], proxy: '元件' },
      { label: '电池', kind: 'em', metric: 'pb', industries: ['电池'] },
      { label: '芯片设备', kind: 'em', metric: 'pe', industries: ['半导体', '专用设备'], proxy: '半导体+专用设备' },
      { label: 'AI算力', kind: 'tech', code: '931688', metric: 'pe' },
      { label: '5G通信', kind: 'em', metric: 'pe', industries: ['通信设备'] },
      { label: 'CPO光模块', kind: 'tech', code: '931723', metric: 'pe' },
    ],
  },
]
