export const DEFAULT_AREA_ID = 1;
export const DEFAULT_COUNT = 50;

export const AREAS = [
  { id: 1, name: '艾欧尼亚' },
  { id: 14, name: '黑色玫瑰' },
  { id: 31, name: '峡谷之巅' },
  { id: 30, name: '男爵领域' },
  { id: 3, name: '祖安' },
  { id: 4, name: '诺克萨斯' },
  { id: 2, name: '比尔吉沃特' },
  { id: 6, name: '德玛西亚' },
  { id: 9, name: '弗雷尔卓德' },
  { id: 5, name: '班德尔城' },
  { id: 7, name: '皮尔特沃夫' },
  { id: 8, name: '战争学院' },
  { id: 10, name: '巨神峰' },
  { id: 11, name: '雷瑟守备' },
  { id: 12, name: '无畏先锋' },
  { id: 13, name: '裁决之地' },
  { id: 15, name: '暗影岛' },
  { id: 16, name: '恕瑞玛' },
  { id: 17, name: '钢铁烈阳' },
  { id: 18, name: '水晶之痕' },
  { id: 19, name: '均衡教派' },
  { id: 20, name: '扭曲丛林' },
  { id: 21, name: '教育网专区' },
  { id: 22, name: '影流' },
  { id: 23, name: '守望之海' },
  { id: 24, name: '征服之海' },
  { id: 25, name: '卡拉曼达' },
  { id: 27, name: '皮城警备' },
  { id: 26, name: '巨龙之巢' },
];

const AREA_MAP = new Map(AREAS.map((area) => [area.id, area]));

export function getAreaById(id) {
  const num = Number(id);
  return AREA_MAP.get(num) || AREA_MAP.get(DEFAULT_AREA_ID);
}
