// Français: machine-translated first pass, awaiting review by a native speaker (see ../../REVIEW.md).
// Product names stay as they are: yoji, yoji Agent, Captain, Capy, Convex, Slack, Asana. Vous, as macOS and iOS use.
// French counts 0 and 1 as singular, so {count} = 0 picks one.
import type { Area } from '..';
import type en from '../en/time';

export default {
  'time.today': 'Aujourd’hui',
  'time.tomorrow': 'Demain',
  'time.endOfWeek': 'Fin de la semaine',
  'time.yesterday': 'Hier',
  'time.at': 'à {time}',
  'time.onAt': 'le {date} à {time}',
  'time.dayTime': '{date} · {time}',
  'time.h': '{h} h',
  'time.m': '{m} min',
  'time.hm': '{h} h {m} min',
  'time.now': 'maintenant',
  'time.ageM': '{n} min',
  'time.ageH': '{n} h',
  'time.ageD': '{n} j',
  'time.ageW': '{n} sem.',
  'time.ageMo': '{n} mois',
  'time.ageY': '{n} an',
  'time.justNow': 'à l’instant',
  'time.ago': 'il y a {age}',
  // Leftovers that fell between the area batches; a first pass like the rest (../../REVIEW.md).
  'time.am': 'AM',
  'time.pm': 'PM',
  'time.amShort': 'am',
  'time.pmShort': 'pm',
  'time.noon': 'Midi',
  'time.withPeriod': '{time} {period}',
  'time.withPeriodShort': '{time}{period}',
  'time.hourWithPeriod': '{hour} {period}',
  'time.hourWithPeriodShort': '{hour}{period}',
} satisfies Area<typeof en>;
