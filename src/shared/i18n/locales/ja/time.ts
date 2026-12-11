// 日本語: machine-translated first pass, awaiting review by a native speaker (see ../../REVIEW.md).
// Product names stay as they are: yoji, yoji Agent, Captain, Capy, Convex, Slack, Asana.
import type { Area } from '..';
import type en from '../en/time';

export default {
  'time.today': '今日',
  'time.tomorrow': '明日',
  'time.endOfWeek': '週の終わり',
  'time.yesterday': '昨日',
  'time.at': '{time}',
  'time.onAt': '{date} {time}',
  'time.dayTime': '{date} · {time}',
  'time.h': '{h}時間',
  'time.m': '{m}分',
  'time.hm': '{h}時間{m}分',
  'time.now': '今',
  'time.ageM': '{n}分',
  'time.ageH': '{n}時間',
  'time.ageD': '{n}日',
  'time.ageW': '{n}週間',
  'time.ageMo': '{n}か月',
  'time.ageY': '{n}年',
  'time.justNow': 'たった今',
  'time.ago': '{age}前',
  // Leftovers that fell between the area batches; a first pass like the rest (../../REVIEW.md).
  'time.am': '午前',
  'time.pm': '午後',
  'time.amShort': '午前',
  'time.pmShort': '午後',
  'time.noon': '正午',
  'time.withPeriod': '{period}{time}',
  'time.withPeriodShort': '{period}{time}',
  'time.hourWithPeriod': '{period}{hour}時',
  'time.hourWithPeriodShort': '{period}{hour}時',
} satisfies Area<typeof en>;
