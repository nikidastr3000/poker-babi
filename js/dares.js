// Localized safe-mode dare cards (after the 4-drink cap)
export const DARES_BY_LANG = {
  uk: [
    'Зроби 10 присідань, не втрачаючи покерфейсу.',
    'Наступну роздачу грай із кам’яним обличчям — за посмішку п’єш ковток води.',
    'Зобрази будь-якого гравця за столом за 15 секунд — хай решта вгадають.',
    'Розкажи найсмішніший блеф або кумедну історію з життя.',
    'Придумай ігрове прізвисько гравцю ліворуч на наступну роздачу.',
    'Скажи щирий комплімент гравцю праворуч.',
    'Роздай наступні карти, коментуючи все як спортивний коментатор.',
    'Оголоси свою наступну ставку максимально драматичним кіношним голосом.',
    'Постій 30 секунд у планці (або зроби 15 віджимань від столу).',
    'Назви три фільми, що найкраще описують твою сьогоднішню вдачу в покері.',
    'Випий склянку води та скажи тост за найвезучішого гравця за столом.',
    'Наступну роздачу говори лише пошепки.',
    'Придумай і покажи фірмовий жест «ва-банк» для цього вечора.',
    'Наспівай приспів будь-якої пісні 2000-х (10 секунд достатньо).',
    'Вгадай, у кого за столом зараз найхитріша посмішка, і поясни чому.',
    'Зроби селфі компанії (якщо всі за) або сфотографуй стіл із картами.',
    'Назви 5 слів на літеру «П» за 5 секунд, пов’язаних із покером або вечором.',
    'Поміняйся місцем із лідером по фішках (за згодою) або з гравцем навпроти.'
  ],
  en: [
    'Do 10 squats while keeping a total poker face.',
    'Play the next hand with a stone face — take a sip of water if you smile.',
    'Act like another player at the table for 15 seconds until someone guesses who.',
    'Share your funniest bluff or most ridiculous real-life story.',
    'Give the player on your left a playful poker nickname for the next hand.',
    'Give a genuine compliment to the player on your right.',
    'Deal the next hand while narrating it like a live sports commentator.',
    'Announce your next bet in your most dramatic movie-trailer voice.',
    'Hold a 30-second plank (or do 15 table push-ups).',
    'Name three movies that describe your poker luck tonight.',
    'Drink a glass of water and toast the luckiest player at the table.',
    'Speak only in a whisper for the entire next hand.',
    'Invent and perform your signature “all-in” celebration gesture.',
    'Hum or sing the chorus of any 2000s hit (10 seconds counts).',
    'Pick who has the sneakiest smile right now and explain why.',
    'Take a group selfie (if everyone agrees) or snap the cards on the table.',
    'Name 5 words starting with “P” related to poker or tonight in 5 seconds.',
    'Swap seats with the chip leader (if they agree) or the player across from you.'
  ],
  ru: [
    'Сделай 10 приседаний, не теряя покерфейса.',
    'Следующую раздачу играй с абсолютно каменным лицом — за улыбку пьёшь глоток воды.',
    'Изобрази любого игрока за столом за 15 секунд — пусть остальные угадают.',
    'Расскажи самый смешной блеф или нелепый случай из жизни.',
    'Придумай игровое прозвище игроку слева — все зовут его так до конца следующей раздачи.',
    'Скажи искренний комплимент игроку справа.',
    'Раздай следующую партию карт сам, комментируя её как спортивный комментатор.',
    'Прочитай следующую ставку максимально драматичным киношным голосом.',
    'Сделай 30 секунд планки (или 15 отжиманий от стола).',
    'Назови три фильма, которые описывают твою сегодняшнюю удачу в покере.',
    'Выпей стакан воды и скажи тост за самого везучего игрока за столом.',
    'Следующую раздачу говори только шёпотом.',
    'Придумай и покажи фирменный жест «ва-банк» для этого вечера.',
    'Вспомни и напой припев любой песни 2000-х (10 секунд достаточно).',
    'Угадай, у кого за столом сейчас самая хитрая улыбка, и объясни почему.',
    'Сделай селфи компании (если все согласны) или просто запечатлей стол с картами.',
    'Назови 5 слов на букву «П» за 5 секунд, связанных с покером или вечером.',
    'Поменяйся стулом с тем, кто сейчас лидирует по фишкам (если он не против), либо с игроком напротив.'
  ]
};

export const DARES = DARES_BY_LANG.ru;

export function getDareByIndex(index, lang = 'ru') {
  const list = DARES_BY_LANG[lang] || DARES_BY_LANG.en;
  if (!Number.isInteger(index) || index < 0 || index >= list.length) {
    return list[0];
  }
  return list[index];
}

export function pickRandomDareIndex(excludeIndices = [], rng = Math.random) {
  const excluded = new Set(
    (Array.isArray(excludeIndices) ? excludeIndices : [excludeIndices]).filter(
      (i) => Number.isInteger(i) && i >= 0 && i < DARES.length
    )
  );
  const candidates = [];
  for (let i = 0; i < DARES.length; i++) {
    if (!excluded.has(i)) candidates.push(i);
  }
  const pool = candidates.length > 0 ? candidates : DARES.map((_, i) => i);
  const idx = Math.floor(rng() * pool.length);
  return pool[Math.max(0, Math.min(pool.length - 1, idx))];
}

export function pickRandomDare(excludeDare = null) {
  const excludeIdx = typeof excludeDare === 'number'
    ? excludeDare
    : excludeDare
      ? DARES.indexOf(excludeDare)
      : -1;
  const idx = pickRandomDareIndex(excludeIdx >= 0 ? [excludeIdx] : []);
  return DARES[idx];
}
