// Zero-dependency i18n module for poker-babi (Ukrainian, English, Russian)
// Safe in both browser and Node.js runtimes.

export const SUPPORTED_LANGS = ['uk', 'en', 'ru'];
const LANG_STORAGE_KEY = 'poker_babi_lang_v1';

const memoryLang = { value: null };

function safeReadLang() {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      return window.localStorage.getItem(LANG_STORAGE_KEY);
    }
  } catch {
    // ignore storage restrictions (Private Mode / WebViews)
  }
  return memoryLang.value;
}

function safeWriteLang(lang) {
  memoryLang.value = lang;
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      window.localStorage.setItem(LANG_STORAGE_KEY, lang);
    }
  } catch {
    // ignore storage restrictions
  }
}

export function detectBrowserLang() {
  if (typeof navigator === 'undefined') return 'ru';
  const candidates = [];
  if (Array.isArray(navigator.languages)) candidates.push(...navigator.languages);
  if (navigator.language) candidates.push(navigator.language);

  for (const raw of candidates) {
    const code = String(raw || '').toLowerCase();
    if (code.startsWith('uk')) return 'uk';
    if (code.startsWith('ru') || code.startsWith('be')) return 'ru';
    if (code.startsWith('en')) return 'en';
  }
  return 'en';
}

let currentLang = null;

export function getLang() {
  if (currentLang && SUPPORTED_LANGS.includes(currentLang)) return currentLang;
  const saved = safeReadLang();
  if (saved && SUPPORTED_LANGS.includes(saved)) {
    currentLang = saved;
    return currentLang;
  }
  currentLang = detectBrowserLang();
  return currentLang;
}

export function setLang(lang) {
  const next = SUPPORTED_LANGS.includes(lang) ? lang : 'uk';
  currentLang = next;
  safeWriteLang(next);
  syncDocumentMeta(next);
  return next;
}

export function syncDocumentMeta(lang = getLang()) {
  if (typeof document === 'undefined') return;
  document.documentElement.lang = lang;
  document.title = t('app.title', {}, lang);
  const desc = document.querySelector('meta[name="description"]');
  if (desc) desc.setAttribute('content', t('app.description', {}, lang));
}

export function makeError(code, fallbackMessage, params = {}) {
  const err = new Error(fallbackMessage);
  err.code = code;
  err.params = params;
  return err;
}

const PLURALS = {
  uk: {
    chips: { one: 'фішка', few: 'фішки', many: 'фішок', other: 'фішки' },
    sips: { one: 'ковток', few: 'ковтки', many: 'ковтків', other: 'ковтка' },
    portions: { one: 'порція', few: 'порції', many: 'порцій', other: 'порції' },
    pots: { one: 'банк', few: 'банки', many: 'банків', other: 'банка' },
    cards: { one: 'карта', few: 'карти', many: 'карт', other: 'карти' },
    players: { one: 'гравець', few: 'гравці', many: 'гравців', other: 'гравця' }
  },
  en: {
    chips: { one: 'chip', other: 'chips' },
    sips: { one: 'sip', other: 'sips' },
    portions: { one: 'drink', other: 'drinks' },
    pots: { one: 'pot', other: 'pots' },
    cards: { one: 'card', other: 'cards' },
    players: { one: 'player', other: 'players' }
  },
  ru: {
    chips: { one: 'фишка', few: 'фишки', many: 'фишек', other: 'фишки' },
    sips: { one: 'глоток', few: 'глотка', many: 'глотков', other: 'глотка' },
    portions: { one: 'порция', few: 'порции', many: 'порций', other: 'порции' },
    pots: { one: 'банк', few: 'банка', many: 'банков', other: 'банка' },
    cards: { one: 'карта', few: 'карты', many: 'карт', other: 'карты' },
    players: { one: 'игрок', few: 'игрока', many: 'игроков', other: 'игрока' }
  }
};

const pluralRulesCache = new Map();

function getPluralCategory(count, lang) {
  let pr = pluralRulesCache.get(lang);
  if (!pr) {
    try {
      pr = new Intl.PluralRules(lang);
    } catch {
      pr = null;
    }
    pluralRulesCache.set(lang, pr);
  }
  const n = Math.abs(Number(count) || 0);
  if (pr) return pr.select(n);
  return n === 1 ? 'one' : 'other';
}

export function tp(unitKey, count, lang = getLang()) {
  const dict = PLURALS[lang] || PLURALS.en;
  const forms = dict[unitKey];
  if (!forms) return String(count);
  const cat = getPluralCategory(count, lang);
  const word = forms[cat] || forms.other || forms.many || forms.one;
  return `${count} ${word}`;
}

export const SAMPLE_NAMES = {
  uk: ['Аліна', 'Макс', 'Софія', 'Артем', 'Даша', 'Нікіта', 'Катя', 'Ілля'],
  en: ['Alina', 'Max', 'Maya', 'Leo', 'Chloe', 'Sam', 'Zoe', 'Alex'],
  ru: ['Алина', 'Макс', 'Аня', 'Боря', 'Вика', 'Глеб', 'Даша', 'Егор']
};

export function getSampleNames(lang = getLang()) {
  return SAMPLE_NAMES[lang] || SAMPLE_NAMES.en;
}

const MESSAGES = {
  uk: {
    'app.title': 'poker-babi — фішки для покеру з друзями',
    'app.description': 'Мобільний трекер фішок, банків, блайндів і підказок відкриття карт для живої гри в покер із друзями.',
    'app.tagline': 'Живі карти · віртуальні фішки',
    'brand.name': 'poker-babi',
    'common.cancel': 'Скасувати',
    'common.save': 'Зберегти',
    'common.close': 'Закрити',
    'common.confirm': 'Підтвердити',
    'common.back': 'Назад',
    'common.player': 'Гравець',
    'common.host': 'Ведучий',
    'common.you': 'Ви',
    'common.all': 'Усі',
    'common.online': 'онлайн',
    'common.offline': 'офлайн',
    'common.no_phone': 'без тел.',
    'lang.label': 'Мова',
    'theme.label': 'Стиль',
    'theme.kawaii': 'Kawaii',
    'theme.kawaii_night': 'Ніч',
    'theme.cardroom': 'Класика',

    'street.preflop': 'Префлоп',
    'street.flop': 'Флоп',
    'street.turn': 'Терн',
    'street.river': 'Рівер',
    'street.showdown': 'Розкриття',

    'pot.main': 'Основний банк',
    'pot.side': 'Побічний банк {n}',
    'pot.single': 'Банк',

    'home.resume_title': 'Повернутися до столу {code}',
    'home.resume_meta': '{name} · {mode}',
    'home.resume_btn': 'Увійти',
    'home.mode_p2p': 'Кожен зі свого тел.',
    'home.mode_local': 'Один телефон',
    'home.tab_create': 'Створити стіл',
    'home.tab_join': 'Увійти за кодом',
    'home.name_label': 'Ваше ім’я',
    'home.name_placeholder': 'Наприклад, Аліна',
    'home.code_label': 'Код кімнати',
    'home.code_placeholder': 'K7M4',
    'home.create_btn': 'Створити стіл',
    'home.create_local_btn': 'Почати на одному телефоні',
    'home.join_btn': 'Увійти за стіл',
    'home.reclaim_btn': 'Зайняти своє місце («{name}»)',
    'home.creating': 'Створюємо…',
    'home.joining': 'Підключаємося…',
    'home.rules_summary': 'Правила вечора: 20 фішок · 1/2 · ліміт 4 порції',
    'home.rule_chips': 'Стартовий стек — {chips}, блайнди {sb}/{bb}. На ва-банку створюються побічні банки автоматично.',
    'home.rule_cards': 'Після кожного раунду ставок ведучий підтверджує відкриття карт (флоп 3, терн 1, рівер 1) — ніхто не ставить зарано.',
    'home.rule_bust': 'За 0 фішок — 1 порція (після ліміту {limit} порцій лише вода, завдання або пропуск) і докупівля +{chips}.',
    'home.rule_sip': '3 програші поспіль на розкритті — ковток (не йде в ліміт {limit} порцій). Пас не рахується, перемога скидає серію.',
    'home.rule_p2p': 'Кімнати працюють через подвійний WSS-релей без серверів і реєстрації. Якщо зайдете з іншого браузера — можна повернути своє місце.',
    'home.err_name': 'Введіть ім’я гравця',
    'home.err_code': 'Введіть 4-символьний код кімнати',

    'conn.title': 'Підключення до столу',
    'conn.opening': 'Відкриваємо стіл…',
    'conn.joining': 'Підключаємося до кімнати {code}…',
    'conn.resuming': 'Відновлюємо стіл {code}…',
    'conn.cancel': 'Скасувати',
    'conn.connected': 'Підключено',
    'conn.reconnecting': 'Перепідключення…',
    'conn.host_open': 'Стіл відкрито',
    'conn.host_online': 'Онлайн: +{count}',
    'conn.host_offline': 'Ведучий офлайн…',
    'conn.local': 'Один телефон',
    'conn.firebase': 'Firebase',

    'topbar.copy_code': 'Код {code} · натисніть для QR',
    'topbar.local_badge': 'Локально · {code}',
    'topbar.hand': 'Роздача #{n}',
    'topbar.lobby': 'Лобі',
    'topbar.undo': 'Скасувати останню дію',
    'topbar.sound_on': 'Вимкнути звук',
    'topbar.sound_off': 'Увімкнути звук',
    'topbar.log': 'Історія столу',
    'topbar.settings': 'Налаштування',

    'local.strip_label': 'Один телефон · Хід:',
    'local.auto': 'Авто-хід',
    'local.auto_off_toast': 'Автоперехід вимкнено',

    'lobby.title': 'Лобі столу',
    'lobby.code_hint': 'Поділіться кодом або QR із друзями',
    'lobby.copy_link': 'Копіювати посилання',
    'lobby.show_qr': 'QR-код',
    'lobby.link_copied': 'Посилання скопійовано',
    'lobby.code_copied': 'Код {code} скопійовано',
    'lobby.players_title': 'Гравці ({count}/10)',
    'lobby.dealer_hint': 'Стрілки міняють порядок місць за годинниковою стрілкою',
    'lobby.move_up': 'Вище',
    'lobby.move_down': 'Нижче',
    'lobby.edit_name': 'Змінити нік',
    'lobby.remove_player': 'Видалити гравця',
    'lobby.add_local_placeholder': 'Додати гравця (ім’я)',
    'lobby.add_manual_summary': '+ Додати гравця без телефону',
    'lobby.add_manual_placeholder': 'Ім’я друга',
    'lobby.add_btn': 'Додати',
    'lobby.start_btn': 'Почати роздачу',
    'lobby.need_two': 'Потрібно мінімум 2 гравці',
    'lobby.wait_host': 'Чекаємо, поки ведучий почне роздачу…',

    'deal.preflop_cue': 'Роздайте по 2 карти кожному · Дилер: {dealer}',
    'deal.preflop_cue_short': 'Роздайте по 2 карти кожному',
    'deal.flop_cue': 'Відкрийте 3 спільні карти (Флоп)',
    'deal.turn_cue': 'Відкрийте 4-ту карту (Терн)',
    'deal.river_cue': 'Відкрийте 5-ту карту (Рівер)',
    'deal.allin_prefix': 'ВА-БАНК! ',
    'deal.allin_flop': 'ВА-БАНК! Відкрийте 3 карти Флопу',
    'deal.allin_turn': 'ВА-БАНК! Відкрийте 4-ту карту (Терн)',
    'deal.allin_river': 'ВА-БАНК! Відкрийте 5-ту карту (Рівер)',
    'deal.showdown_cue': 'Розкриття — відкрийте свої 2 карти!',
    'deal.hand_over_cue': 'Роздачу завершено',
    'deal.btn_flop': 'Флоп відкрито (3 карти) →',
    'deal.btn_turn': 'Терн відкрито (4-та) →',
    'deal.btn_river': 'Рівер відкрито (5-та) →',
    'deal.btn_all_showdown': 'Усі 5 → Розкриття',
    'deal.wait_host': 'Чекаємо підтвердження ведучого, що карти на столі',
    'deal.cards_label': 'Карти столу: {revealed}/5',

    'table.pot': 'Банк',
    'table.bet_col': 'Ставка',
    'table.stack_col': 'Стек',
    'table.your_stack': 'Ваш стек',
    'table.actor_stack': 'Стек {name}',
    'table.to_call': 'До кола',
    'table.turn_you': 'Ваш хід',
    'table.turn_other': 'Хід: {name}',
    'table.turn_showdown': 'Ведучий обирає переможця',
    'table.status_folded': 'Пас',
    'table.status_allin': 'Ва-банк',
    'table.status_check': 'Чек',
    'table.status_out': 'Не в роздачі',
    'table.status_wait': 'Чекає',
    'table.status_bust': '0 фішок',
    'table.proxy_toggle': 'За гравця',
    'table.proxy_active': 'Ходите за {name}',
    'table.proxy_close': 'Приховати',
    'table.waiting_for': 'Чекаємо хід: {name}',

    'act.fold': 'Пас',
    'act.fold_confirm': 'Точно пас?',
    'act.check': 'Чек',
    'act.call': 'Колл {n}',
    'act.call_allin': 'Колл {n} · Ва-банк',
    'act.call_allin_confirm': 'Точно ва-банк {n}?',
    'act.raise': 'Підвищити',
    'act.bet': 'Ставка',
    'act.allin': 'Ва-банк · {n}',
    'act.allin_confirm': 'Точно ва-банк {n}?',
    'act.raise_title': 'Ставка до',
    'act.raise_min': 'Мін {n}',
    'act.raise_allin': 'Усі {n}',
    'act.raise_confirm': 'До {n}',
    'act.raise_allin_confirm': 'Ва-банк до {n}',
    'act.close_raise': 'Назад',

    'showdown.title': 'Оберіть переможців',
    'showdown.split_hint': 'Можна обрати кількох (поділити банк)',
    'showdown.eligible': 'Претенденти:',
    'showdown.confirm_single': 'Віддати {amount} → {names}',
    'showdown.confirm_multi': 'Присудити банки ({count})',
    'showdown.wait_host': 'Ведучий розкриває банки — перевірте карти на столі',
    'showdown.result_title': 'Підсумок роздачі #{n}',
    'showdown.uncalled': 'Повернено зайву ставку: {items}',
    'showdown.blocking': 'Чекаємо підтвердження картки (+{chips}): {names}',
    'showdown.next_hand': 'Наступна роздача',
    'showdown.wait_next': 'Чекаємо наступної роздачі…',
    'showdown.open_penalty': 'Моя картка',

    'penalty.banner_portion': 'Картка за 0 фішок (+{chips})',
    'penalty.banner_sip': '3 програші поспіль — ковток',
    'penalty.banner_btn': 'Відкрити',
    'penalty.portion_safe_title': 'Фішки закінчились — вода або завдання',
    'penalty.portion_title': 'Фішки закінчились — випийте 1 порцію',
    'penalty.portion_safe_sub': 'Досягнуто ліміт {limit} порцій: лише вода, завдання або пропуск, потім +{chips}.',
    'penalty.portion_sub': 'Можна безалкогольне або пропустити. Після підтвердження отримаєте +{chips}.',
    'penalty.sip_safe_title': '3 програші на розкритті — вода або завдання',
    'penalty.sip_title': '3 програші поспіль — зробіть ковток',
    'penalty.sip_safe_sub': 'Ліміт {limit} порцій досягнуто: вода, завдання або пропуск.',
    'penalty.sip_sub': 'Ковток не йде в ліміт {limit} порцій. Можна безалкогольне або пропустити.',
    'penalty.dare_label': 'Завдання',
    'penalty.reroll': 'Інше завдання',
    'penalty.btn_alcohol': 'Виконано (алкоголь)',
    'penalty.btn_non_alc': 'Безалкогольне',
    'penalty.btn_water': 'Вода',
    'penalty.btn_dare': 'Завдання виконано',
    'penalty.btn_skip': 'Пропустити',
    'penalty.for_player': 'Картка: {name}',
    'penalty.meter': 'Порції: {count}/{limit}',

    'modal.qr_title': 'Запросити друзів',
    'modal.qr_hint': 'Скануйте камерою телефону або поділіться кодом {code}.',
    'modal.log_title': 'Історія столу',
    'modal.log_empty': 'Поки що порожньо',
    'modal.settings_title': 'Налаштування',
    'modal.conn_section': 'Зв’язок',
    'modal.brokers_label': 'Канали WSS: {online}/{total}',
    'modal.reconnect_btn': 'Перепідключитися',
    'modal.reconnected': 'Зв’язок відновлено',
    'modal.players_section': 'Гравці та ніки',
    'modal.evening_section': 'Лічильники вечора',
    'modal.metric_portions': 'Порції',
    'modal.metric_sips': 'Ковтки',
    'modal.metric_safe': 'Вода/завд.',
    'modal.transfer_host': 'Зробити ведучим',
    'modal.danger_section': 'Вихід зі столу',
    'modal.leave_room': 'Вийти з кімнати',
    'modal.close_room': 'Закрити стіл для всіх',
    'modal.rename_title': 'Змінити нікнейм',
    'modal.rename_label': 'Нове ім’я ({old})',
    'modal.rename_placeholder': 'До 20 символів',
    'modal.rename_saved': 'Ім’я оновлено',
    'modal.confirm_close_title': 'Закрити стіл для всіх?',
    'modal.confirm_close_body': 'Усі друзі вийдуть із кімнати {code}, а поточну партію буде завершено.',
    'modal.confirm_close_btn': 'Так, закрити',
    'modal.confirm_leave_title': 'Вийти з кімнати {code}?',
    'modal.confirm_leave_body': 'Ви зможете повернутися пізніше за кодом, поки ведучий тримає стіл відкритим.',
    'modal.confirm_leave_btn': 'Вийти',
    'modal.confirm_kick_title': 'Видалити гравця «{name}»?',
    'modal.confirm_kick_body': 'Якщо йде роздача, його фішки в банку збережуться, а хід перейде далі.',
    'modal.confirm_kick_btn': 'Видалити',

    'toast.copied': 'Скопійовано',
    'toast.copy_fail': 'Не вдалося скопіювати',
    'toast.street_deal': '{street} — відкрийте карти на столі',
    'toast.your_turn': 'Ваш хід!',
    'toast.local_no_qr': 'Режим «Один телефон» працює без інтернету та QR',

    'log.room_created': '{host} створив стіл {code}',
    'log.player_joined': '{name} приєднується до столу',
    'log.player_removed': '{name} залишає стіл',
    'log.player_renamed': '{old} тепер {name}',
    'log.player_rebound': '{name} повертається за стіл',
    'log.new_host': '{name} — новий ведучий',
    'log.host_transferred': 'Права ведучого передано: {name}',
    'log.hand_started': 'Роздача #{n}: блайнди {sb} ({sbAmt}) і {bb} ({bbAmt})',
    'log.street_opened': '— {street} ({cards}/5 карт) —',
    'log.action_fold': '{name}: Пас',
    'log.action_check': '{name}: Чек',
    'log.action_call': '{name}: Колл {amount}',
    'log.action_call_allin': '{name}: Колл {amount} (Ва-банк!)',
    'log.action_bet': '{name}: Ставка {amount}',
    'log.action_raise': '{name}: Підвищення до {amount}',
    'log.action_allin': '{name}: Ва-банк! (+{added}, усього {total})',
    'log.action_allin_raise': '{name}: Ва-банк до {amount}!',
    'log.fold_win': '{name} забирає банк {amount} (усі скинули)',
    'log.uncalled_return': 'Повернення зайвої ставки: {name} +{amount}',
    'log.uncontested_win': 'Неоспорюваний побічний банк: {name} +{amount}',
    'log.showdown_start': 'Розкриття! Банк: {amount} ({potsText})',
    'log.pot_awarded': '{potLabel} ({amount}): {winners}',
    'log.penalty_bust_safe': '{name} (0 фішок): вода або завдання, потім +{chips}',
    'log.penalty_bust': '{name} (0 фішок): 1 порція, потім +{chips}',
    'log.penalty_sip_safe': '{name}: 3 програші поспіль — вода або завдання',
    'log.penalty_sip': '{name}: 3 програші поспіль — ковток',
    'log.pen_alcohol': '{name}: порція ({count}/{limit})',
    'log.pen_sip': '{name}: зроблено ковток',
    'log.pen_non_alc': '{name}: безалкогольне',
    'log.pen_water': '{name}: вода',
    'log.pen_dare': '{name}: завдання виконано',
    'log.pen_skip': '{name}: пропуск',
    'log.rebuy': '{name} отримує +{amount}',
    'log.undo': 'Ведучий скасував останню дію',

    'err.ROOM_NOT_FOUND': 'Кімнату {code} не знайдено',
    'err.NO_ACTOR_UID': 'Не визначено ідентифікатор гравця',
    'err.EMPTY_NAME': 'Введіть ім’я гравця',
    'err.ROOM_FULL': 'У кімнаті максимум 10 гравців',
    'err.DUPLICATE_NAME': 'Гравець із таким іменем уже за столом',
    'err.HOST_ONLY': 'Це може робити лише ведучий',
    'err.RENAME_FORBIDDEN': 'Немає прав змінювати це ім’я',
    'err.INVALID_DIRECTION': 'Некоректний напрямок переміщення',
    'err.SEAT_LOCKED_IN_HAND': 'Місця можна міняти лише між роздачами',
    'err.LAST_PLAYER': 'Не можна видалити останнього гравця за столом',
    'err.ALREADY_HOST': 'Цей гравець уже ведучий',
    'err.PLAYER_NOT_FOUND': 'Гравця не знайдено',
    'err.INVALID_UID': 'Не вказано ID гравця',
    'err.CANNOT_REBIND_HOST': 'Не можна перепідключити місце ведучого',
    'err.UID_TAKEN': 'Цей ID уже зайнятий іншим гравцем',
    'err.HAND_IN_PROGRESS': 'Поточна роздача ще не завершена',
    'err.BLOCKING_REBUY': 'Спочатку підтвердіть картку (+{chips}): {names}',
    'err.MIN_PLAYERS': 'Для роздачі потрібно мінімум 2 гравці з фішками',
    'err.NOT_BETTING_PHASE': 'Зараз не етап ставок',
    'err.NOT_DEAL_PHASE': 'Зараз не етап відкриття карт',
    'err.NOT_YOUR_TURN': 'Зараз хід іншого гравця',
    'err.TURN_CHANGED': 'Хід уже перейшов до іншого гравця',
    'err.NO_ACTIVE_TURN': 'Зараз немає активного ходу',
    'err.CANNOT_ACT': 'Ви не можете зробити хід',
    'err.CANNOT_CHECK': 'Не можна чекати — потрібно зрівняти ставку',
    'err.NOTHING_TO_CALL': 'Нічого зрівнювати',
    'err.RAISE_UNAVAILABLE': 'Підвищення зараз недоступне',
    'err.INVALID_RAISE_AMOUNT': 'Ставка має бути цілим числом від {min} до {max}',
    'err.NO_ALLIN_CHIPS': 'Немає фішок для ва-банку',
    'err.UNKNOWN_ACTION': 'Невідома дія: {action}',
    'err.UNKNOWN_COMMAND': 'Невідома команда: {command}',
    'err.NOT_SHOWDOWN': 'Зараз не етап розкриття',
    'err.MISSING_WINNER': 'Оберіть переможця для: {pot}',
    'err.INCONSISTENT_WINNERS': 'Суперечливий вибір переможців між банками',
    'err.PENALTY_FORBIDDEN': 'Немає прав підтвердити цю картку',
    'err.SAFE_MODE_ONLY': 'Після {limit} порцій доступні лише вода, завдання або пропуск',
    'err.INVALID_PENALTY_CHOICE': 'Недоступний варіант для цієї картки',
    'err.NO_UNDO': 'Немає кроків для скасування',
    'err.NAME_IN_USE': 'Гравець «{name}» уже за столом. Якщо це ви — натисніть «Зайняти своє місце».',
    'err.KICKED': 'Вас видалили з кімнати',
    'err.P2P_HOST_LOCKED': 'У P2P-режимі ведучий не може передати або видалити свою роль',
    'err.HOST_TIMEOUT': 'Ведучий кімнати {code} не відповідає. Перевірте код і що у ведучого відкритий сайт.',
    'err.CMD_TIMEOUT': 'Ведучий не відповів вчасно — спробуйте ще раз',
    'err.OFFLINE_RETRY': 'Немає зв’язку — перепідключаємося, повторіть за мить',
    'err.NOT_CONNECTED': 'Ви не підключені до кімнати',
    'err.CONN_CLOSED': 'З’єднання закрито',
    'err.NO_BROKERS': 'Не налаштовано сервери підключення',
    'err.BROKER_UNREACHABLE': 'Сервер столу недоступний — перевірте інтернет або оберіть «Один телефон»',
    'err.NO_SAVED_ROOM': 'Збережену кімнату {code} не знайдено на цьому пристрої',
    'err.HOST_CLOSED_ROOM': 'Ведучий закрив стіл',
    'err.ACTION_FAILED': 'Дію не виконано',
    'err.WS_UNSUPPORTED': 'WebSocket не підтримується цим браузером',
    'err.MQTT_TIMEOUT': 'Таймаут підключення до сервера',
    'err.MQTT_SUB_REJECTED': 'Сервер відхилив підписку на канал',
    'err.MQTT_SUB_TIMEOUT': 'Таймаут підписки на канал',
    'err.MQTT_CONNACK': 'Відмова підключення (код {code})',
    'err.MQTT_STRING_TOO_LONG': 'Повідомлення занадто довге для передачі',
    'err.MQTT_PACKET_TOO_LARGE': 'Пакет даних занадто великий',
    'err.QR_TOO_LONG': 'Посилання занадто довге для QR-коду',
    'err.TX_CONFLICT': 'Кімната оновилася — повторіть дію',
    'err.FB_CONFIG_INVALID': 'Потрібні коректні apiKey та databaseURL (https://...)',
    'err.FB_CONFIG_EMPTY': 'Вставте об’єкт firebaseConfig з Firebase Console',
    'err.FB_CONFIG_NO_OBJ': 'Не знайдено об’єкт {...} з налаштуваннями Firebase',
    'err.FB_CONFIG_PARSE': 'Не вдалося розібрати конфіг Firebase',
    'err.FB_CONFIG_FIELDS': 'У конфігу бракує apiKey або databaseURL'
  },

  en: {
    'app.title': 'poker-babi — poker chips with friends',
    'app.description': 'Mobile poker chip tracker, pots, blinds, and card-reveal prompts for live games with real cards.',
    'app.tagline': 'Real cards · virtual chips',
    'brand.name': 'poker-babi',
    'common.cancel': 'Cancel',
    'common.save': 'Save',
    'common.close': 'Close',
    'common.confirm': 'Confirm',
    'common.back': 'Back',
    'common.player': 'Player',
    'common.host': 'Host',
    'common.you': 'You',
    'common.all': 'All',
    'common.online': 'online',
    'common.offline': 'offline',
    'common.no_phone': 'no phone',
    'lang.label': 'Language',
    'theme.label': 'Theme',
    'theme.kawaii': 'Kawaii',
    'theme.kawaii_night': 'Night',
    'theme.cardroom': 'Classic',

    'street.preflop': 'Preflop',
    'street.flop': 'Flop',
    'street.turn': 'Turn',
    'street.river': 'River',
    'street.showdown': 'Showdown',

    'pot.main': 'Main pot',
    'pot.side': 'Side pot {n}',
    'pot.single': 'Pot',

    'home.resume_title': 'Return to table {code}',
    'home.resume_meta': '{name} · {mode}',
    'home.resume_btn': 'Rejoin',
    'home.mode_p2p': 'Each on own phone',
    'home.mode_local': 'One phone',
    'home.tab_create': 'Create table',
    'home.tab_join': 'Join by code',
    'home.name_label': 'Your name',
    'home.name_placeholder': 'e.g. Alina',
    'home.code_label': 'Room code',
    'home.code_placeholder': 'K7M4',
    'home.create_btn': 'Create table',
    'home.create_local_btn': 'Start on one phone',
    'home.join_btn': 'Join table',
    'home.reclaim_btn': 'Reclaim seat (“{name}”)',
    'home.creating': 'Creating…',
    'home.joining': 'Connecting…',
    'home.rules_summary': 'House rules: 20 chips · 1/2 · 4-drink cap',
    'home.rule_chips': 'Starting stack is {chips}, blinds {sb}/{bb}. All-in side pots are computed automatically.',
    'home.rule_cards': 'After each betting round the host confirms board cards (Flop 3, Turn 1, River 1) so nobody bets early.',
    'home.rule_bust': 'At 0 chips: 1 drink (after {limit} drinks only water, dare, or skip) and +{chips} rebuy.',
    'home.rule_sip': '3 showdown losses in a row: 1 sip (does not count toward the {limit}-drink cap). Folding keeps your streak; winning resets it.',
    'home.rule_p2p': 'Rooms sync via a dual WSS relay with no signup. Rejoin from another browser anytime by reclaiming your seat.',
    'home.err_name': 'Enter a player name',
    'home.err_code': 'Enter a 4-character room code',

    'conn.title': 'Connecting to table',
    'conn.opening': 'Opening table…',
    'conn.joining': 'Joining room {code}…',
    'conn.resuming': 'Restoring table {code}…',
    'conn.cancel': 'Cancel',
    'conn.connected': 'Connected',
    'conn.reconnecting': 'Reconnecting…',
    'conn.host_open': 'Table open',
    'conn.host_online': 'Online: +{count}',
    'conn.host_offline': 'Host offline…',
    'conn.local': 'One phone',
    'conn.firebase': 'Firebase',

    'topbar.copy_code': 'Code {code} · tap for QR',
    'topbar.local_badge': 'Local · {code}',
    'topbar.hand': 'Hand #{n}',
    'topbar.lobby': 'Lobby',
    'topbar.undo': 'Undo last action',
    'topbar.sound_on': 'Mute sound',
    'topbar.sound_off': 'Enable sound',
    'topbar.log': 'Table log',
    'topbar.settings': 'Settings',

    'local.strip_label': 'One phone · Turn:',
    'local.auto': 'Auto-follow',
    'local.auto_off_toast': 'Auto-follow paused',

    'lobby.title': 'Table lobby',
    'lobby.code_hint': 'Share the code or QR with your friends',
    'lobby.copy_link': 'Copy invite link',
    'lobby.show_qr': 'QR code',
    'lobby.link_copied': 'Invite link copied',
    'lobby.code_copied': 'Code {code} copied',
    'lobby.players_title': 'Players ({count}/10)',
    'lobby.dealer_hint': 'Use arrows to order seats clockwise',
    'lobby.move_up': 'Move up',
    'lobby.move_down': 'Move down',
    'lobby.edit_name': 'Edit nickname',
    'lobby.remove_player': 'Remove player',
    'lobby.add_local_placeholder': 'Add player name',
    'lobby.add_manual_summary': '+ Add player without phone',
    'lobby.add_manual_placeholder': 'Friend’s name',
    'lobby.add_btn': 'Add',
    'lobby.start_btn': 'Start hand',
    'lobby.need_two': 'Need at least 2 players',
    'lobby.wait_host': 'Waiting for host to start the hand…',

    'deal.preflop_cue': 'Deal 2 cards each · Dealer: {dealer}',
    'deal.preflop_cue_short': 'Deal 2 cards each',
    'deal.flop_cue': 'Open 3 community cards (Flop)',
    'deal.turn_cue': 'Open 4th card (Turn)',
    'deal.river_cue': 'Open 5th card (River)',
    'deal.allin_prefix': 'ALL-IN! ',
    'deal.allin_flop': 'ALL-IN! Open 3 Flop cards',
    'deal.allin_turn': 'ALL-IN! Open 4th card (Turn)',
    'deal.allin_river': 'ALL-IN! Open 5th card (River)',
    'deal.showdown_cue': 'Showdown — reveal your hole cards!',
    'deal.hand_over_cue': 'Hand complete',
    'deal.btn_flop': 'Flop opened (3 cards) →',
    'deal.btn_turn': 'Turn opened (4th) →',
    'deal.btn_river': 'River opened (5th) →',
    'deal.btn_all_showdown': 'All 5 → Showdown',
    'deal.wait_host': 'Waiting for host to confirm cards are open',
    'deal.cards_label': 'Board cards: {revealed}/5',

    'table.pot': 'Pot',
    'table.bet_col': 'Bet',
    'table.stack_col': 'Stack',
    'table.your_stack': 'Your stack',
    'table.actor_stack': '{name}’s stack',
    'table.to_call': 'To call',
    'table.turn_you': 'Your turn',
    'table.turn_other': 'Turn: {name}',
    'table.turn_showdown': 'Host is picking winners',
    'table.status_folded': 'Fold',
    'table.status_allin': 'All-in',
    'table.status_check': 'Check',
    'table.status_out': 'Sitting out',
    'table.status_wait': 'Waiting',
    'table.status_bust': '0 chips',
    'table.proxy_toggle': 'Act for player',
    'table.proxy_active': 'Acting for {name}',
    'table.proxy_close': 'Hide',
    'table.waiting_for': 'Waiting for {name}',

    'act.fold': 'Fold',
    'act.fold_confirm': 'Confirm fold?',
    'act.check': 'Check',
    'act.call': 'Call {n}',
    'act.call_allin': 'Call {n} · All-in',
    'act.call_allin_confirm': 'Shove {n}?',
    'act.raise': 'Raise',
    'act.bet': 'Bet',
    'act.allin': 'All-in · {n}',
    'act.allin_confirm': 'Confirm all-in {n}?',
    'act.raise_title': 'Raise to',
    'act.raise_min': 'Min {n}',
    'act.raise_allin': 'All {n}',
    'act.raise_confirm': 'To {n}',
    'act.raise_allin_confirm': 'All-in to {n}',
    'act.close_raise': 'Back',

    'showdown.title': 'Pick winners',
    'showdown.split_hint': 'Select multiple to split a pot',
    'showdown.eligible': 'Eligible:',
    'showdown.confirm_single': 'Award {amount} → {names}',
    'showdown.confirm_multi': 'Award pots ({count})',
    'showdown.wait_host': 'Host is awarding pots — show your cards!',
    'showdown.result_title': 'Hand #{n} result',
    'showdown.uncalled': 'Uncalled bet returned: {items}',
    'showdown.blocking': 'Waiting for card confirmation (+{chips}): {names}',
    'showdown.next_hand': 'Next hand',
    'showdown.wait_next': 'Waiting for next hand…',
    'showdown.open_penalty': 'My card',

    'penalty.banner_portion': '0-chip card (+{chips})',
    'penalty.banner_sip': '3 losses in a row — sip',
    'penalty.banner_btn': 'Open',
    'penalty.portion_safe_title': 'Out of chips — water or dare',
    'penalty.portion_title': 'Out of chips — take 1 drink',
    'penalty.portion_safe_sub': '{limit}-drink cap reached: water, dare, or skip, then +{chips}.',
    'penalty.portion_sub': 'Non-alcoholic or skip is fine too. Confirm to receive +{chips}.',
    'penalty.sip_safe_title': '3 showdown losses — water or dare',
    'penalty.sip_title': '3 losses in a row — take a sip',
    'penalty.sip_safe_sub': '{limit}-drink cap reached: water, dare, or skip.',
    'penalty.sip_sub': 'A sip does not count toward the {limit}-drink cap. Non-alc or skip is fine.',
    'penalty.dare_label': 'Dare',
    'penalty.reroll': 'Another dare',
    'penalty.btn_alcohol': 'Done (drink)',
    'penalty.btn_non_alc': 'Non-alcoholic',
    'penalty.btn_water': 'Water',
    'penalty.btn_dare': 'Dare done',
    'penalty.btn_skip': 'Skip',
    'penalty.for_player': 'Card: {name}',
    'penalty.meter': 'Drinks: {count}/{limit}',

    'modal.qr_title': 'Invite friends',
    'modal.qr_hint': 'Scan with a phone camera or share code {code}.',
    'modal.log_title': 'Table log',
    'modal.log_empty': 'No actions yet',
    'modal.settings_title': 'Settings',
    'modal.conn_section': 'Connection',
    'modal.brokers_label': 'WSS relays: {online}/{total}',
    'modal.reconnect_btn': 'Reconnect now',
    'modal.reconnected': 'Connection restored',
    'modal.players_section': 'Players & nicknames',
    'modal.evening_section': 'Evening counters',
    'modal.metric_portions': 'Drinks',
    'modal.metric_sips': 'Sips',
    'modal.metric_safe': 'Water/dare',
    'modal.transfer_host': 'Make host',
    'modal.danger_section': 'Leave table',
    'modal.leave_room': 'Leave room',
    'modal.close_room': 'Close table for all',
    'modal.rename_title': 'Edit nickname',
    'modal.rename_label': 'New name ({old})',
    'modal.rename_placeholder': 'Up to 20 characters',
    'modal.rename_saved': 'Nickname updated',
    'modal.confirm_close_title': 'Close table for everyone?',
    'modal.confirm_close_body': 'All friends will exit room {code} and this game will end.',
    'modal.confirm_close_btn': 'Yes, close',
    'modal.confirm_leave_title': 'Leave room {code}?',
    'modal.confirm_leave_body': 'You can rejoin later with the code while the host keeps the table open.',
    'modal.confirm_leave_btn': 'Leave',
    'modal.confirm_kick_title': 'Remove “{name}”?',
    'modal.confirm_kick_body': 'If a hand is active, their chips stay in the pot and play continues.',
    'modal.confirm_kick_btn': 'Remove',

    'toast.copied': 'Copied',
    'toast.copy_fail': 'Could not copy',
    'toast.street_deal': '{street} — open board cards',
    'toast.your_turn': 'Your turn!',
    'toast.local_no_qr': 'One-phone mode works offline without QR',

    'log.room_created': '{host} created table {code}',
    'log.player_joined': '{name} joined the table',
    'log.player_removed': '{name} left the table',
    'log.player_renamed': '{old} is now {name}',
    'log.player_rebound': '{name} reconnected to the table',
    'log.new_host': '{name} is now host',
    'log.host_transferred': 'Host transferred to {name}',
    'log.hand_started': 'Hand #{n}: blinds {sb} ({sbAmt}) & {bb} ({bbAmt})',
    'log.street_opened': '— {street} ({cards}/5 cards) —',
    'log.action_fold': '{name}: Fold',
    'log.action_check': '{name}: Check',
    'log.action_call': '{name}: Call {amount}',
    'log.action_call_allin': '{name}: Call {amount} (All-in!)',
    'log.action_bet': '{name}: Bet {amount}',
    'log.action_raise': '{name}: Raise to {amount}',
    'log.action_allin': '{name}: All-in! (+{added}, total {total})',
    'log.action_allin_raise': '{name}: All-in to {amount}!',
    'log.fold_win': '{name} wins pot {amount} (everyone folded)',
    'log.uncalled_return': 'Uncalled bet returned: {name} +{amount}',
    'log.uncontested_win': 'Uncontested side pot: {name} +{amount}',
    'log.showdown_start': 'Showdown! Pot: {amount} ({potsText})',
    'log.pot_awarded': '{potLabel} ({amount}): {winners}',
    'log.penalty_bust_safe': '{name} (0 chips): water or dare, then +{chips}',
    'log.penalty_bust': '{name} (0 chips): 1 drink, then +{chips}',
    'log.penalty_sip_safe': '{name}: 3 losses in a row — water or dare',
    'log.penalty_sip': '{name}: 3 losses in a row — take a sip',
    'log.pen_alcohol': '{name}: drink ({count}/{limit})',
    'log.pen_sip': '{name}: took a sip',
    'log.pen_non_alc': '{name}: non-alcoholic',
    'log.pen_water': '{name}: water',
    'log.pen_dare': '{name}: completed dare',
    'log.pen_skip': '{name}: skipped',
    'log.rebuy': '{name} receives +{amount}',
    'log.undo': 'Host undid last action',

    'err.ROOM_NOT_FOUND': 'Room {code} not found',
    'err.NO_ACTOR_UID': 'Missing player ID',
    'err.EMPTY_NAME': 'Enter a player name',
    'err.ROOM_FULL': 'Maximum 10 players per room',
    'err.DUPLICATE_NAME': 'That nickname is already taken at this table',
    'err.HOST_ONLY': 'Only the host can do this',
    'err.RENAME_FORBIDDEN': 'Not allowed to rename this player',
    'err.INVALID_DIRECTION': 'Invalid seat direction',
    'err.SEAT_LOCKED_IN_HAND': 'Seats can only be reordered between hands',
    'err.LAST_PLAYER': 'Cannot remove the last player',
    'err.ALREADY_HOST': 'Already the host',
    'err.PLAYER_NOT_FOUND': 'Player not found',
    'err.INVALID_UID': 'Missing player ID',
    'err.CANNOT_REBIND_HOST': 'Cannot reclaim the host seat',
    'err.UID_TAKEN': 'This ID is already used by another player',
    'err.HAND_IN_PROGRESS': 'Current hand is not finished yet',
    'err.BLOCKING_REBUY': 'Confirm card first (+{chips}): {names}',
    'err.MIN_PLAYERS': 'Need at least 2 players with chips',
    'err.NOT_BETTING_PHASE': 'Not in a betting round',
    'err.NOT_DEAL_PHASE': 'Not waiting for card reveal',
    'err.NOT_YOUR_TURN': 'It is another player’s turn',
    'err.TURN_CHANGED': 'Turn already moved to another player',
    'err.NO_ACTIVE_TURN': 'No active turn right now',
    'err.CANNOT_ACT': 'Cannot act right now',
    'err.CANNOT_CHECK': 'Cannot check — must call the bet',
    'err.NOTHING_TO_CALL': 'Nothing to call',
    'err.RAISE_UNAVAILABLE': 'Raise is not available',
    'err.INVALID_RAISE_AMOUNT': 'Bet must be a whole number from {min} to {max}',
    'err.NO_ALLIN_CHIPS': 'No chips left to go all-in',
    'err.UNKNOWN_ACTION': 'Unknown action: {action}',
    'err.UNKNOWN_COMMAND': 'Unknown command: {command}',
    'err.NOT_SHOWDOWN': 'Not at showdown yet',
    'err.MISSING_WINNER': 'Select winner(s) for: {pot}',
    'err.INCONSISTENT_WINNERS': 'Winners conflict across main and side pots',
    'err.PENALTY_FORBIDDEN': 'Not allowed to resolve this card',
    'err.SAFE_MODE_ONLY': 'After {limit} drinks only water, dare, or skip is allowed',
    'err.INVALID_PENALTY_CHOICE': 'Option not allowed for this card',
    'err.NO_UNDO': 'Nothing to undo',
    'err.NAME_IN_USE': '“{name}” is already seated. If that is you, tap “Reclaim seat”.',
    'err.KICKED': 'You were removed from the room',
    'err.P2P_HOST_LOCKED': 'In P2P mode the host seat cannot be transferred or removed',
    'err.HOST_TIMEOUT': 'Host of room {code} is not responding. Check the code and host’s tab.',
    'err.CMD_TIMEOUT': 'Host did not reply in time — please try again',
    'err.OFFLINE_RETRY': 'Offline — reconnecting, retry in a second',
    'err.NOT_CONNECTED': 'Not connected to a room',
    'err.CONN_CLOSED': 'Connection closed',
    'err.NO_BROKERS': 'No relay servers configured',
    'err.BROKER_UNREACHABLE': 'Relay unreachable — check internet or switch to “One phone”',
    'err.NO_SAVED_ROOM': 'Saved room {code} was not found on this device',
    'err.HOST_CLOSED_ROOM': 'Host closed the table',
    'err.ACTION_FAILED': 'Action failed',
    'err.WS_UNSUPPORTED': 'WebSocket is not supported in this browser',
    'err.MQTT_TIMEOUT': 'Connection timed out',
    'err.MQTT_SUB_REJECTED': 'Broker rejected subscription',
    'err.MQTT_SUB_TIMEOUT': 'Subscription timed out',
    'err.MQTT_CONNACK': 'Connection refused (code {code})',
    'err.MQTT_STRING_TOO_LONG': 'Message is too long to send',
    'err.MQTT_PACKET_TOO_LARGE': 'Data packet is too large',
    'err.QR_TOO_LONG': 'URL is too long for a QR code',
    'err.TX_CONFLICT': 'Room changed — please retry',
    'err.FB_CONFIG_INVALID': 'Valid apiKey and databaseURL (https://...) required',
    'err.FB_CONFIG_EMPTY': 'Paste firebaseConfig from Firebase Console',
    'err.FB_CONFIG_NO_OBJ': 'No {...} config object found',
    'err.FB_CONFIG_PARSE': 'Failed to parse Firebase config',
    'err.FB_CONFIG_FIELDS': 'Config is missing apiKey or databaseURL'
  },

  ru: {
    'app.title': 'poker-babi — фишки для покера с друзьями',
    'app.description': 'Мобильный счётчик фишек, банков, блайндов и подсказок открытия карт для живой игры в покер с друзьями.',
    'app.tagline': 'Живые карты · виртуальные фишки',
    'brand.name': 'poker-babi',
    'common.cancel': 'Отмена',
    'common.save': 'Сохранить',
    'common.close': 'Закрыть',
    'common.confirm': 'Подтвердить',
    'common.back': 'Назад',
    'common.player': 'Игрок',
    'common.host': 'Ведущий',
    'common.you': 'Вы',
    'common.all': 'Все',
    'common.online': 'онлайн',
    'common.offline': 'офлайн',
    'common.no_phone': 'без тел.',
    'lang.label': 'Язык',
    'theme.label': 'Стиль',
    'theme.kawaii': 'Kawaii',
    'theme.kawaii_night': 'Ночь',
    'theme.cardroom': 'Классика',

    'street.preflop': 'Префлоп',
    'street.flop': 'Флоп',
    'street.turn': 'Тёрн',
    'street.river': 'Ривер',
    'street.showdown': 'Вскрытие',

    'pot.main': 'Основной банк',
    'pot.side': 'Побочный банк {n}',
    'pot.single': 'Банк',

    'home.resume_title': 'Вернуться к столу {code}',
    'home.resume_meta': '{name} · {mode}',
    'home.resume_btn': 'Войти',
    'home.mode_p2p': 'Каждый со своего тел.',
    'home.mode_local': 'Один телефон',
    'home.tab_create': 'Создать стол',
    'home.tab_join': 'Войти по коду',
    'home.name_label': 'Ваше имя',
    'home.name_placeholder': 'Например, Алина',
    'home.code_label': 'Код комнаты',
    'home.code_placeholder': 'K7M4',
    'home.create_btn': 'Создать стол',
    'home.create_local_btn': 'Начать на одном телефоне',
    'home.join_btn': 'Войти за стол',
    'home.reclaim_btn': 'Занять своё место («{name}»)',
    'home.creating': 'Создаём…',
    'home.joining': 'Подключаемся…',
    'home.rules_summary': 'Правила вечера: 20 фишек · 1/2 · лимит 4 порции',
    'home.rule_chips': 'Стартовый стек — {chips}, блайнды {sb}/{bb}. На ва-банке побочные банки считаются автоматически.',
    'home.rule_cards': 'После каждого круга ставок ведущий подтверждает открытие карт (флоп 3, тёрн 1, ривер 1) — никто не ставит раньше времени.',
    'home.rule_bust': 'За 0 фишек — 1 порция (после лимита {limit} порций только вода, задание или пропуск) и докупка +{chips}.',
    'home.rule_sip': '3 проигрыша подряд на вскрытии — глоток (не идёт в лимит {limit} порций). Пас не считается, победа обнуляет серию.',
    'home.rule_p2p': 'Комнаты работают через двойной WSS-релей без серверов и регистрации. Из другого браузера можно вернуть своё место.',
    'home.err_name': 'Введите имя игрока',
    'home.err_code': 'Введите 4-значный код комнаты',

    'conn.title': 'Подключение к столу',
    'conn.opening': 'Открываем стол…',
    'conn.joining': 'Подключаемся к комнате {code}…',
    'conn.resuming': 'Восстанавливаем стол {code}…',
    'conn.cancel': 'Отмена',
    'conn.connected': 'Подключено',
    'conn.reconnecting': 'Переподключение…',
    'conn.host_open': 'Стол открыт',
    'conn.host_online': 'Онлайн: +{count}',
    'conn.host_offline': 'Ведущий офлайн…',
    'conn.local': 'Один телефон',
    'conn.firebase': 'Firebase',

    'topbar.copy_code': 'Код {code} · нажмите для QR',
    'topbar.local_badge': 'Локально · {code}',
    'topbar.hand': 'Раздача #{n}',
    'topbar.lobby': 'Лобби',
    'topbar.undo': 'Отменить последнее действие',
    'topbar.sound_on': 'Выключить звук',
    'topbar.sound_off': 'Включить звук',
    'topbar.log': 'История стола',
    'topbar.settings': 'Настройки',

    'local.strip_label': 'Один телефон · Ход:',
    'local.auto': 'Авто-ход',
    'local.auto_off_toast': 'Автопереход выключен',

    'lobby.title': 'Лобби стола',
    'lobby.code_hint': 'Поделитесь кодом или QR с друзьями',
    'lobby.copy_link': 'Копировать ссылку',
    'lobby.show_qr': 'QR-код',
    'lobby.link_copied': 'Ссылка скопирована',
    'lobby.code_copied': 'Код {code} скопирован',
    'lobby.players_title': 'Игроки ({count}/10)',
    'lobby.dealer_hint': 'Стрелки меняют порядок мест по часовой стрелке',
    'lobby.move_up': 'Выше',
    'lobby.move_down': 'Ниже',
    'lobby.edit_name': 'Изменить ник',
    'lobby.remove_player': 'Удалить игрока',
    'lobby.add_local_placeholder': 'Добавить игрока (имя)',
    'lobby.add_manual_summary': '+ Добавить игрока без телефона',
    'lobby.add_manual_placeholder': 'Имя друга',
    'lobby.add_btn': 'Добавить',
    'lobby.start_btn': 'Начать раздачу',
    'lobby.need_two': 'Нужно минимум 2 игрока',
    'lobby.wait_host': 'Ждём, пока ведущий начнёт раздачу…',

    'deal.preflop_cue': 'Раздайте по 2 карты каждому · Дилер: {dealer}',
    'deal.preflop_cue_short': 'Раздайте по 2 карты каждому',
    'deal.flop_cue': 'Откройте 3 общие карты (Флоп)',
    'deal.turn_cue': 'Откройте 4-ю карту (Тёрн)',
    'deal.river_cue': 'Откройте 5-ю карту (Ривер)',
    'deal.allin_prefix': 'ВА-БАНК! ',
    'deal.allin_flop': 'ВА-БАНК! Откройте 3 карты Флопа',
    'deal.allin_turn': 'ВА-БАНК! Откройте 4-ю карту (Тёрн)',
    'deal.allin_river': 'ВА-БАНК! Откройте 5-ю карту (Ривер)',
    'deal.showdown_cue': 'Вскрытие — откройте свои 2 карты!',
    'deal.hand_over_cue': 'Раздача завершена',
    'deal.btn_flop': 'Флоп открыт (3 карты) →',
    'deal.btn_turn': 'Тёрн открыт (4-я) →',
    'deal.btn_river': 'Ривер открыт (5-я) →',
    'deal.btn_all_showdown': 'Все 5 → Вскрытие',
    'deal.wait_host': 'Ждём подтверждения ведущего, что карты на столе',
    'deal.cards_label': 'Карты стола: {revealed}/5',

    'table.pot': 'Банк',
    'table.bet_col': 'Ставка',
    'table.stack_col': 'Стек',
    'table.your_stack': 'Твой стек',
    'table.actor_stack': 'Стек {name}',
    'table.to_call': 'До кола',
    'table.turn_you': 'Твой ход',
    'table.turn_other': 'Ход: {name}',
    'table.turn_showdown': 'Ведущий выбирает победителя',
    'table.status_folded': 'Пас',
    'table.status_allin': 'Ва-банк',
    'table.status_check': 'Чек',
    'table.status_out': 'Не в раздаче',
    'table.status_wait': 'Ждёт',
    'table.status_bust': '0 фишек',
    'table.proxy_toggle': 'За игрока',
    'table.proxy_active': 'Ходите за {name}',
    'table.proxy_close': 'Скрыть',
    'table.waiting_for': 'Ждём ход: {name}',

    'act.fold': 'Пас',
    'act.fold_confirm': 'Точно пас?',
    'act.check': 'Чек',
    'act.call': 'Колл {n}',
    'act.call_allin': 'Колл {n} · Ва-банк',
    'act.call_allin_confirm': 'Точно ва-банк {n}?',
    'act.raise': 'Повысить',
    'act.bet': 'Ставка',
    'act.allin': 'Ва-банк · {n}',
    'act.allin_confirm': 'Точно ва-банк {n}?',
    'act.raise_title': 'Ставка до',
    'act.raise_min': 'Мин {n}',
    'act.raise_allin': 'Все {n}',
    'act.raise_confirm': 'До {n}',
    'act.raise_allin_confirm': 'Ва-банк до {n}',
    'act.close_raise': 'Назад',

    'showdown.title': 'Выберите победителей',
    'showdown.split_hint': 'Можно выбрать нескольких (поделить банк)',
    'showdown.eligible': 'Претенденты:',
    'showdown.confirm_single': 'Отдать {amount} → {names}',
    'showdown.confirm_multi': 'Присудить банки ({count})',
    'showdown.wait_host': 'Ведущий присуждает банки — покажите карты!',
    'showdown.result_title': 'Итог раздачи #{n}',
    'showdown.uncalled': 'Возврат лишней ставки: {items}',
    'showdown.blocking': 'Ждём подтверждения карточки (+{chips}): {names}',
    'showdown.next_hand': 'Следующая раздача',
    'showdown.wait_next': 'Ждём следующую раздачу…',
    'showdown.open_penalty': 'Моя карточка',

    'penalty.banner_portion': 'Карточка за 0 фишек (+{chips})',
    'penalty.banner_sip': '3 проигрыша подряд — глоток',
    'penalty.banner_btn': 'Открыть',
    'penalty.portion_safe_title': 'Фишки кончились — вода или задание',
    'penalty.portion_title': 'Фишки кончились — выпей 1 порцию',
    'penalty.portion_safe_sub': 'Достигнут лимит {limit} порций: только вода, задание или пропуск, затем +{chips}.',
    'penalty.portion_sub': 'Можно безалкогольное или пропустить. После подтверждения получишь +{chips}.',
    'penalty.sip_safe_title': '3 проигрыша на вскрытии — вода или задание',
    'penalty.sip_title': '3 проигрыша подряд — сделай глоток',
    'penalty.sip_safe_sub': 'Лимит {limit} порций достигнут: вода, задание или пропуск.',
    'penalty.sip_sub': 'Глоток не идёт в счёт {limit} порций. Можно безалкогольно или пропустить.',
    'penalty.dare_label': 'Задание',
    'penalty.reroll': 'Другое задание',
    'penalty.btn_alcohol': 'Выполнено (алкоголь)',
    'penalty.btn_non_alc': 'Безалкогольное',
    'penalty.btn_water': 'Вода',
    'penalty.btn_dare': 'Задание выполнено',
    'penalty.btn_skip': 'Пропустить',
    'penalty.for_player': 'Карточка: {name}',
    'penalty.meter': 'Порции: {count}/{limit}',

    'modal.qr_title': 'Пригласить друзей',
    'modal.qr_hint': 'Сканируйте камерой телефона или передайте код {code}.',
    'modal.log_title': 'История стола',
    'modal.log_empty': 'Пока пусто',
    'modal.settings_title': 'Настройки',
    'modal.conn_section': 'Связь',
    'modal.brokers_label': 'Каналы WSS: {online}/{total}',
    'modal.reconnect_btn': 'Переподключиться',
    'modal.reconnected': 'Связь восстановлена',
    'modal.players_section': 'Игроки и ники',
    'modal.evening_section': 'Счётчики вечера',
    'modal.metric_portions': 'Порции',
    'modal.metric_sips': 'Глотки',
    'modal.metric_safe': 'Вода/зад.',
    'modal.transfer_host': 'Сделать ведущим',
    'modal.danger_section': 'Выход из стола',
    'modal.leave_room': 'Выйти из комнаты',
    'modal.close_room': 'Закрыть стол для всех',
    'modal.rename_title': 'Изменить никнейм',
    'modal.rename_label': 'Новое имя ({old})',
    'modal.rename_placeholder': 'До 20 символов',
    'modal.rename_saved': 'Имя обновлено',
    'modal.confirm_close_title': 'Закрыть стол для всех?',
    'modal.confirm_close_body': 'Все друзья выйдут из комнаты {code}, и текущая игра завершится.',
    'modal.confirm_close_btn': 'Да, закрыть',
    'modal.confirm_leave_title': 'Выйти из комнаты {code}?',
    'modal.confirm_leave_body': 'Вы сможете вернуться позже по коду, пока ведущий держит стол открытым.',
    'modal.confirm_leave_btn': 'Выйти',
    'modal.confirm_kick_title': 'Удалить игрока «{name}»?',
    'modal.confirm_kick_body': 'Если идёт раздача, его фишки останутся в банке, а ход перейдёт дальше.',
    'modal.confirm_kick_btn': 'Удалить',

    'toast.copied': 'Скопировано',
    'toast.copy_fail': 'Не удалось скопировать',
    'toast.street_deal': '{street} — откройте карты на столе',
    'toast.your_turn': 'Твой ход!',
    'toast.local_no_qr': 'Режим «Один телефон» работает без интернета и QR',

    'log.room_created': '{host} создал стол {code}',
    'log.player_joined': '{name} за столом',
    'log.player_removed': '{name} покинул стол',
    'log.player_renamed': '{old} теперь {name}',
    'log.player_rebound': '{name} вернулся за стол',
    'log.new_host': '{name} — новый ведущий',
    'log.host_transferred': 'Права ведущего переданы: {name}',
    'log.hand_started': 'Раздача #{n}: блайнды {sb} ({sbAmt}) и {bb} ({bbAmt})',
    'log.street_opened': '— {street} ({cards}/5 карт) —',
    'log.action_fold': '{name}: Пас',
    'log.action_check': '{name}: Чек',
    'log.action_call': '{name}: Колл {amount}',
    'log.action_call_allin': '{name}: Колл {amount} (Ва-банк!)',
    'log.action_bet': '{name}: Ставка {amount}',
    'log.action_raise': '{name}: Повышение до {amount}',
    'log.action_allin': '{name}: Ва-банк! (+{added}, всего {total})',
    'log.action_allin_raise': '{name}: Ва-банк до {amount}!',
    'log.fold_win': '{name} забирает банк {amount} (все сбросили)',
    'log.uncalled_return': 'Возврат лишней ставки: {name} +{amount}',
    'log.uncontested_win': 'Неоспоримый побочный банк: {name} +{amount}',
    'log.showdown_start': 'Вскрытие! Банк: {amount} ({potsText})',
    'log.pot_awarded': '{potLabel} ({amount}): {winners}',
    'log.penalty_bust_safe': '{name} (0 фишек): вода или задание, затем +{chips}',
    'log.penalty_bust': '{name} (0 фишек): 1 порция, затем +{chips}',
    'log.penalty_sip_safe': '{name}: 3 проигрыша подряд — вода или задание',
    'log.penalty_sip': '{name}: 3 проигрыша подряд — глоток',
    'log.pen_alcohol': '{name}: порция ({count}/{limit})',
    'log.pen_sip': '{name}: сделан глоток',
    'log.pen_non_alc': '{name}: безалкогольное',
    'log.pen_water': '{name}: вода',
    'log.pen_dare': '{name}: задание выполнено',
    'log.pen_skip': '{name}: пропуск',
    'log.rebuy': '{name} получает +{amount}',
    'log.undo': 'Ведущий отменил последнее действие',

    'err.ROOM_NOT_FOUND': 'Комната {code} не найдена',
    'err.NO_ACTOR_UID': 'Не определён идентификатор игрока',
    'err.EMPTY_NAME': 'Введите имя игрока',
    'err.ROOM_FULL': 'В комнате максимум 10 игроков',
    'err.DUPLICATE_NAME': 'Игрок с таким именем уже за столом',
    'err.HOST_ONLY': 'Это может делать только ведущий',
    'err.RENAME_FORBIDDEN': 'Нет прав изменять это имя',
    'err.INVALID_DIRECTION': 'Некорректное направление перемещения',
    'err.SEAT_LOCKED_IN_HAND': 'Рассадку можно менять только между раздачами',
    'err.LAST_PLAYER': 'Нельзя удалить последнего игрока за столом',
    'err.ALREADY_HOST': 'Этот игрок уже ведущий',
    'err.PLAYER_NOT_FOUND': 'Игрок не найден',
    'err.INVALID_UID': 'Не указан идентификатор игрока',
    'err.CANNOT_REBIND_HOST': 'Нельзя перепривязать место ведущего',
    'err.UID_TAKEN': 'Этот идентификатор уже занят другим игроком',
    'err.HAND_IN_PROGRESS': 'Текущая раздача ещё не завершена',
    'err.BLOCKING_REBUY': 'Сначала подтвердите карточку (+{chips}): {names}',
    'err.MIN_PLAYERS': 'Для раздачи нужно минимум 2 игрока с фишками',
    'err.NOT_BETTING_PHASE': 'Сейчас не идёт круг торговли',
    'err.NOT_DEAL_PHASE': 'Сейчас не этап открытия карт',
    'err.NOT_YOUR_TURN': 'Сейчас ход другого игрока',
    'err.TURN_CHANGED': 'Ход уже перешёл к другому игроку',
    'err.NO_ACTIVE_TURN': 'Сейчас нет активного хода',
    'err.CANNOT_ACT': 'Вы не можете сделать ход',
    'err.CANNOT_CHECK': 'Нельзя сделать чек — нужно уравнять ставку',
    'err.NOTHING_TO_CALL': 'Нечего уравнивать',
    'err.RAISE_UNAVAILABLE': 'Повышение сейчас недоступно',
    'err.INVALID_RAISE_AMOUNT': 'Ставка должна быть целым числом от {min} до {max}',
    'err.NO_ALLIN_CHIPS': 'Нет фишек для ва-банка',
    'err.UNKNOWN_ACTION': 'Неизвестное действие: {action}',
    'err.UNKNOWN_COMMAND': 'Неизвестная команда: {command}',
    'err.NOT_SHOWDOWN': 'Сейчас не этап вскрытия',
    'err.MISSING_WINNER': 'Выберите победителя для: {pot}',
    'err.INCONSISTENT_WINNERS': 'Противоречивый выбор победителей между банками',
    'err.PENALTY_FORBIDDEN': 'Нет прав подтвердить карточку',
    'err.SAFE_MODE_ONLY': 'После {limit} порций доступны только вода, задание или пропуск',
    'err.INVALID_PENALTY_CHOICE': 'Недоступный вариант для этой карточки',
    'err.NO_UNDO': 'Нет шагов для отмены',
    'err.NAME_IN_USE': 'Игрок «{name}» уже за столом. Если это вы — нажмите «Занять своё место».',
    'err.KICKED': 'Вас удалили из комнаты',
    'err.P2P_HOST_LOCKED': 'В P2P-режиме ведущий не может передать или удалить свою роль',
    'err.HOST_TIMEOUT': 'Ведущий комнаты {code} не отвечает. Проверьте код и что у ведущего открыт сайт.',
    'err.CMD_TIMEOUT': 'Ведущий не ответил вовремя — попробуйте ещё раз',
    'err.OFFLINE_RETRY': 'Нет связи — переподключаемся, повторите через пару секунд',
    'err.NOT_CONNECTED': 'Вы не подключены к комнате',
    'err.CONN_CLOSED': 'Соединение закрыто',
    'err.NO_BROKERS': 'Не настроены серверы подключения',
    'err.BROKER_UNREACHABLE': 'Сервер стола недоступен — проверьте интернет или выберите «Один телефон»',
    'err.NO_SAVED_ROOM': 'Сохранённая комната {code} не найдена на этом устройстве',
    'err.HOST_CLOSED_ROOM': 'Ведущий закрыл стол',
    'err.ACTION_FAILED': 'Действие не выполнено',
    'err.WS_UNSUPPORTED': 'WebSocket не поддерживается этим браузером',
    'err.MQTT_TIMEOUT': 'Таймаут подключения к серверу',
    'err.MQTT_SUB_REJECTED': 'Сервер отклонил подписку на канал',
    'err.MQTT_SUB_TIMEOUT': 'Таймаут подписки на канал',
    'err.MQTT_CONNACK': 'Отказ подключения (код {code})',
    'err.MQTT_STRING_TOO_LONG': 'Сообщение слишком длинное для отправки',
    'err.MQTT_PACKET_TOO_LARGE': 'Пакет данных слишком большой',
    'err.QR_TOO_LONG': 'Ссылка слишком длинная для QR-кода',
    'err.TX_CONFLICT': 'Комната изменилась — повторите действие',
    'err.FB_CONFIG_INVALID': 'Нужны корректные apiKey и databaseURL (https://...)',
    'err.FB_CONFIG_EMPTY': 'Вставьте объект firebaseConfig из Firebase Console',
    'err.FB_CONFIG_NO_OBJ': 'Не найден объект {...} с настройками Firebase',
    'err.FB_CONFIG_PARSE': 'Не удалось разобрать конфиг Firebase',
    'err.FB_CONFIG_FIELDS': 'В конфиге не хватает apiKey или databaseURL'
  }
};

function interpolate(template, params = {}) {
  return String(template).replace(/\{(\w+)\}/g, (match, name) => {
    if (Object.prototype.hasOwnProperty.call(params, name) && params[name] !== undefined && params[name] !== null) {
      return String(params[name]);
    }
    return match;
  });
}

export function t(key, params = {}, lang = getLang()) {
  const dict = MESSAGES[lang] || MESSAGES.en;
  const fallback = MESSAGES.ru[key] ?? MESSAGES.en[key] ?? key;
  const template = dict[key] ?? fallback;
  return interpolate(template, params);
}

export function formatPotLabel(potOrIndex, lang = getLang()) {
  if (typeof potOrIndex === 'number') {
    return potOrIndex === 0 ? t('pot.main', {}, lang) : t('pot.side', { n: potOrIndex }, lang);
  }
  if (potOrIndex && typeof potOrIndex.potIndex === 'number') {
    return potOrIndex.potIndex === 0
      ? t('pot.main', {}, lang)
      : t('pot.side', { n: potOrIndex.potIndex }, lang);
  }
  if (potOrIndex && potOrIndex.id === 'pot_0') return t('pot.main', {}, lang);
  if (potOrIndex && typeof potOrIndex.id === 'string' && potOrIndex.id.startsWith('pot_')) {
    const n = Number(potOrIndex.id.slice(4));
    if (Number.isFinite(n) && n > 0) return t('pot.side', { n }, lang);
  }
  if (potOrIndex && potOrIndex.label) return potOrIndex.label;
  return t('pot.single', {}, lang);
}

export function formatError(err, lang = getLang()) {
  if (!err) return t('err.ACTION_FAILED', {}, lang);
  if (typeof err === 'string') return err;
  const code = err.code;
  if (code) {
    const key = `err.${code}`;
    if ((MESSAGES[lang] && MESSAGES[lang][key]) || (MESSAGES.en && MESSAGES.en[key])) {
      const params = { ...(err.params || {}) };
      if (code === 'MISSING_WINNER' && typeof params.potIndex === 'number') {
        params.pot = formatPotLabel(params.potIndex, lang);
      }
      return t(key, params, lang);
    }
  }
  return err.message || String(err);
}

export function formatLogEntry(entry, lang = getLang()) {
  if (!entry) return '';
  if (typeof entry === 'string') return entry;
  if (typeof entry === 'object' && entry.k) {
    const raw = entry.p || {};
    const params = { ...raw };
    if (raw.street) params.street = t(`street.${raw.street}`, {}, lang);
    if (raw.potIndex !== undefined) params.potLabel = formatPotLabel(raw.potIndex, lang);
    if (raw.potsCount !== undefined) params.potsText = raw.potsCount > 1 ? tp('pots', raw.potsCount, lang) : t('pot.main', {}, lang).toLowerCase();
    return t(entry.k, params, lang);
  }
  return String(entry);
}
