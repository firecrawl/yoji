// Español: machine-translated first pass, awaiting review by a native speaker (see ../../REVIEW.md).
// Product names stay as they are: yoji, yoji Agent, Captain, Capy, Convex, Slack, Asana.
import type { Area } from '..';
import type en from '../en/time';

export default {
  'time.today': 'Hoy',
  'time.tomorrow': 'Mañana',
  'time.endOfWeek': 'Final de la semana',
  'time.yesterday': 'Ayer',
  'time.at': 'a las {time}',
  'time.onAt': 'el {date} a las {time}',
  'time.dayTime': '{date} · {time}',
  'time.h': '{h} h',
  'time.m': '{m} min',
  'time.hm': '{h} h {m} min',
  'time.now': 'ahora',
  'time.ageM': '{n} min',
  'time.ageH': '{n} h',
  'time.ageD': '{n} d',
  'time.ageW': '{n} sem',
  'time.ageMo': '{n} mes',
  'time.ageY': '{n} a',
  'time.justNow': 'justo ahora',
  'time.ago': 'hace {age}',
  // Leftovers that fell between the area batches; a first pass like the rest (../../REVIEW.md).
  'time.am': 'a. m.',
  'time.pm': 'p. m.',
  'time.amShort': 'a. m.',
  'time.pmShort': 'p. m.',
  'time.noon': '12 p. m.',
  'time.withPeriod': '{time} {period}',
  'time.withPeriodShort': '{time} {period}',
  'time.hourWithPeriod': '{hour} {period}',
  'time.hourWithPeriodShort': '{hour} {period}',
} satisfies Area<typeof en>;
