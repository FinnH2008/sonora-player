export type TourStage =
  /** Normale Seiten, Player und Blätter geschlossen. */
  'pages' | 'player' | 'lyrics' | 'queue' | 'lab' | 'more';

export type TourPage =
  | 'overview'
  | 'albums'
  | 'galaxy'
  | 'playlists'
  | 'favorites'
  | 'search'
  | 'radio'
  | 'jam'
  | 'alarm'
  | 'history'
  | 'account'
  | 'admin';

export type TourChapterId =
  'start' | 'library' | 'player' | 'sound' | 'house' | 'you';

export const TOUR_CHAPTERS: readonly { id: TourChapterId; title: string }[] = [
  { id: 'start', title: 'Ankommen' },
  { id: 'library', title: 'Musik finden' },
  { id: 'player', title: 'Der Player' },
  { id: 'sound', title: 'Klang' },
  { id: 'house', title: 'Zusammen hören' },
  { id: 'you', title: 'Deins daraus machen' },
];

export interface TourStep {
  id: string;
  chapter: TourChapterId;
  title: string;
  text: string;
  /** Wert von data-tour am gezeigten Element; ohne steht die Karte mittig. */
  target?: string;
  stage: TourStage;
  page?: TourPage;
  /** Die ganze Seite bleibt hell, die Karte steht unten. */
  showsPage?: boolean;
  /** Das beleuchtete Element darf angefasst werden. Die Aufforderung dazu. */
  tryIt?: string;
  /** Führt diese Filterwelt hörbar vor, danach klingt alles wie zuvor. */
  sound?: 'underwater';
  /** Legt das Lied im Player auf den Plattenspieler. */
  showsTurntable?: boolean;
  /** Statt „Weiter“: spielt etwas an, damit es im Player etwas zu sehen gibt. */
  playsMusic?: boolean;
}

export interface TourSituation {
  hasMusic: boolean;
  /** Es liegt ein Titel im Player, kein Radio. */
  hasTrack: boolean;
  isPlaying: boolean;
  /** Die Musik läuft auf einem Lautsprecher, dort gibt es keine Filter. */
  hasSpeaker: boolean;
  /** Der laufende Titel hat einen Songtext. */
  hasLyrics: boolean;
  isAdmin: boolean;
  /** Fenster-App ohne Server: keine Party, keine Verwaltung von Konten. */
  isStandalone: boolean;
  /** Maus und Tastatur statt Finger. */
  hasKeyboard: boolean;
}

function librarySteps(hasKeyboard: boolean, hasMusic: boolean): TourStep[] {
  const steps: TourStep[] = [
    {
      id: 'library',
      chapter: 'library',
      target: 'library-nav',
      title: 'Deine Mediathek',
      text: 'Oben wechselst du zwischen Alben, Künstlern, Ordnern, Playlists und mehr. Die Reihe lässt sich zur Seite schieben.',
      stage: 'pages',
      page: 'albums',
    },
  ];
  if (hasMusic) {
    steps.push(
      {
        id: 'galaxy',
        chapter: 'library',
        title: 'Die Galaxie',
        text: 'Jeder Titel ist ein Stern. Was ähnlich klingt, liegt nah beieinander. Zieh dich durch den Himmel und tippe einen Stern an, um ihn zu hören.',
        stage: 'pages',
        page: 'galaxy',
        showsPage: true,
      },
      {
        id: 'galaxy-draw',
        chapter: 'library',
        target: 'galaxy-tools',
        title: 'Eine Playlist zeichnen',
        text: 'Mit dem Weg-Symbol ziehst du eine Linie durch die Sterne. Aus allen Liedern entlang der Linie wird eine Playlist, die sich langsam verwandelt.',
        stage: 'pages',
        page: 'galaxy',
      },
    );
  }
  steps.push(
    {
      id: 'playlists',
      chapter: 'library',
      title: 'Playlists',
      text: 'Stell dir selbst welche zusammen, oder gib Regeln vor und Sonora füllt sie von allein. Ist die lokale KI eingerichtet, genügt ein Satz wie „ruhig, für einen Regenabend“.',
      stage: 'pages',
      page: 'playlists',
      showsPage: true,
    },
    {
      id: 'favorites',
      chapter: 'library',
      title: 'Titel und Favoriten',
      text: 'Alle Lieder an einem Ort, und unter „Favoriten“ alles, dem du ein Herz gegeben hast. An jedem Titel findest du drei Punkte: als Nächstes spielen, in eine Playlist legen, ein Radio daraus starten oder teilen.',
      stage: 'pages',
      page: 'favorites',
      showsPage: true,
    },
    {
      id: 'search',
      chapter: 'library',
      target: 'tab-search',
      title: 'Suche',
      text: hasKeyboard
        ? 'Findet Titel, Alben und Künstler, während du tippst. Mit Strg+K (am Mac ⌘K) suchst du von überall aus und erreichst auch jede Funktion.'
        : 'Findet Titel, Alben und Künstler, während du tippst.',
      stage: 'pages',
      page: 'search',
    },
  );
  return steps;
}

function playerSteps(hasLyrics: boolean): TourStep[] {
  return [
    {
      id: 'dock',
      chapter: 'player',
      target: 'now-playing',
      title: 'Was gerade läuft',
      text: 'Die kleine Leiste ist immer da. Antippen öffnet den großen Player, zur Seite wischen wechselt den Titel.',
      stage: 'pages',
      page: 'overview',
    },
    {
      id: 'wave',
      chapter: 'player',
      target: 'player-wave',
      title: 'Das ist dein Lied',
      text: 'Die Wellenform zeigt, wo es laut und wo es leise wird. So findest du den Refrain mit einem Blick.',
      tryIt: 'Probier es: Tippe irgendwo in die Welle.',
      stage: 'player',
    },
    {
      id: 'buttons',
      chapter: 'player',
      target: 'player-buttons',
      title: 'Zufall und Wiederholen',
      text: 'Links außen mischst du die Reihenfolge, rechts außen wiederholst du alles oder nur ein Lied. Auch ein Wisch über das Cover wechselt den Titel.',
      stage: 'player',
    },
    {
      id: 'turntable',
      chapter: 'player',
      target: 'player-stage',
      title: 'Auf den Plattenspieler',
      text: 'Aus dem Cover wird eine Platte, die sich mit der Musik dreht.',
      tryIt: 'Probier es: Dreh die Platte mit dem Finger, dann spulst du.',
      stage: 'player',
      showsTurntable: true,
    },
    {
      id: 'look',
      chapter: 'player',
      target: 'player-look',
      title: 'Sieh ihn, wie du magst',
      text: 'Hier wählst du das Aussehen: Cover, Plattenspieler, Spektrum, eine Kugel, einen Receiver oder ein Tischradio. Alle bewegen sich zur Musik.',
      stage: 'player',
    },
    {
      id: 'heart',
      chapter: 'player',
      target: 'player-heart',
      title: 'Ein Herz vergeben',
      text: 'So landet ein Lied in deinen Favoriten. Am Handy geht es auch mit einem Doppeltipp auf das Cover.',
      stage: 'player',
    },
    {
      id: 'share',
      chapter: 'player',
      target: 'player-share',
      title: 'Ein Lied verschicken',
      text: 'Sonora macht aus Cover und Songzeile eine Karte, als Bild oder kurzes Video für deine Story.',
      stage: 'player',
    },
    {
      id: 'queue',
      chapter: 'player',
      target: 'player-queue',
      title: 'Was als Nächstes kommt',
      text: 'Hier steht die Reihenfolge. Zieh Titel an eine andere Stelle oder wirf sie raus.',
      stage: 'queue',
    },
    hasLyrics
      ? {
          id: 'lyrics',
          chapter: 'player',
          target: 'lyrics-lines',
          title: 'Mitlesen',
          text: 'Der Songtext läuft Zeile für Zeile mit. Über „Karaoke“ kommst du auf die Bühne, mit Scheinwerfern und Publikum.',
          tryIt: 'Probier es: Tippe auf eine Zeile, um dorthin zu springen.',
          stage: 'lyrics',
        }
      : {
          id: 'lyrics',
          chapter: 'player',
          target: 'player-lyrics',
          title: 'Mitlesen und mitsingen',
          text: 'Hat ein Lied einen Text, läuft er Zeile für Zeile mit. Über „Karaoke“ kommst du auf die Bühne, mit Scheinwerfern und Publikum. Bei diesem Titel fehlt er noch.',
          stage: 'lyrics',
        },
  ];
}

function soundSteps(hasSpeaker: boolean): TourStep[] {
  if (hasSpeaker) {
    return [
      {
        id: 'lab-away',
        chapter: 'sound',
        title: 'Klang gibt es auf diesem Gerät',
        text: 'Filterwelten und Equalizer rechnet dein Gerät selbst. Solange ein Lautsprecher spielt, sind sie ausgeblendet. Hol die Musik hierher, dann steht unten wieder „Klang“.',
        stage: 'player',
      },
    ];
  }
  return [
    {
      id: 'lab',
      chapter: 'sound',
      target: 'lab-worlds',
      title: 'Zwölf Filterwelten',
      text: 'Dein Lied ist gerade unter Wasser getaucht. Jede Welt verändert den Klang und taucht den ganzen Player in ihre Stimmung.',
      tryIt: 'Probier es: Tippe eine andere Welt an.',
      stage: 'lab',
      sound: 'underwater',
    },
    {
      id: 'lab-pad',
      chapter: 'sound',
      target: 'lab-pad',
      title: 'Den Klang anfassen',
      text: 'Der Punkt auf dem Cover formt die Welt: Jede Richtung verändert etwas anderes.',
      tryIt: 'Probier es: Zieh den Punkt herum.',
      stage: 'lab',
      sound: 'underwater',
    },
    {
      id: 'lab-tools',
      chapter: 'sound',
      target: 'lab-tools',
      title: 'Feiner einstellen',
      text: 'Hier liegen die Regler der Filterwelt, der Equalizer mit zehn Bändern und deine eigenen gespeicherten Klänge. „Original“ zeigt dir jederzeit den Unterschied.',
      stage: 'lab',
      sound: 'underwater',
    },
    {
      id: 'signal',
      chapter: 'sound',
      target: 'player-signal',
      title: 'Qualität, Übergänge, Schlaf-Timer',
      text: 'Ein Tipp hierauf zeigt den Weg der Musik bis zu dir. Dort wählst du Qualität und Tempo, lässt Lieder wie beim DJ ineinander übergehen und stellst den Schlaf-Timer.',
      stage: 'player',
    },
  ];
}

/** Die Schritte richten sich danach, was es gerade wirklich zu sehen gibt. */
export function tourSteps(situation: TourSituation): TourStep[] {
  const {
    hasMusic,
    hasTrack,
    isPlaying,
    hasSpeaker,
    isAdmin,
    isStandalone,
    hasKeyboard,
  } = situation;
  const steps: TourStep[] = [
    {
      id: 'welcome',
      chapter: 'start',
      title: 'Schön, dass du da bist',
      text: 'Ich führe dich einmal durch alles, was Sonora kann. Du kannst jederzeit aufhören oder gleich zu dem springen, was dich interessiert.',
      stage: 'pages',
      page: 'overview',
    },
    {
      id: 'overview',
      chapter: 'start',
      title: 'Jetzt hören',
      text: 'Deine Startseite. Hier geht es mit angefangenen Titeln weiter, dazu neue Alben und Musik, die zu deiner Stimmung passt.',
      stage: 'pages',
      page: 'overview',
      showsPage: true,
    },
    {
      id: 'tabs',
      chapter: 'start',
      target: 'dock',
      title: 'Vier Wege',
      text: 'Jetzt hören, Mediathek, Suche und Mehr. Von hier kommst du überall hin.',
      stage: 'pages',
      page: 'overview',
    },
    ...librarySteps(hasKeyboard, hasMusic),
  ];
  if (!hasMusic) {
    steps.push({
      id: 'no-music',
      chapter: 'player',
      title: 'Noch ist es still',
      text: isAdmin
        ? 'Unter „Mehr“ und dann „Verwaltung“ verbindest du deinen Musikordner. Schau den Rundgang danach noch einmal an, dann zeigt er dir auch Player und Klang.'
        : 'Sobald Musik da ist, lohnt sich der Rundgang noch einmal. Dann zeigt er dir auch Player und Klang.',
      stage: 'pages',
      page: 'overview',
    });
  } else if (!hasTrack || !isPlaying) {
    steps.push({
      id: 'play',
      chapter: 'player',
      title: 'Und jetzt mit Musik',
      text: 'Der Player ist das Herz von Sonora. Am besten siehst und hörst du ihn, wenn etwas läuft.',
      stage: 'pages',
      page: 'overview',
      playsMusic: true,
    });
  }
  if (hasMusic && hasTrack) {
    steps.push(...playerSteps(situation.hasLyrics), ...soundSteps(hasSpeaker), {
      id: 'device',
      chapter: 'house',
      target: 'player-device',
      title: 'Auf einen Lautsprecher',
      text: hasSpeaker
        ? 'Deine Musik läuft gerade dort, und dieser Player ist die Fernbedienung. Tippe hier und wähle „Dieses Gerät“, um sie an derselben Stelle zurückzuholen.'
        : 'Wähle hier einen Lautsprecher in deinem WLAN, und die Musik zieht an derselben Stelle dorthin um. Der Player wird dann zur Fernbedienung, mit Lautstärke. „Dieses Gerät“ holt sie zurück.',
      stage: 'player',
    });
  }
  if (!isStandalone) {
    steps.push({
      id: 'party',
      chapter: 'house',
      title: 'Party',
      text: 'Starte eine Party und zeig den Code, der im Cover steckt. Gäste scannen ihn, wünschen sich Lieder, stimmen ab und schicken Reaktionen. Ganz ohne Konto.',
      stage: 'pages',
      page: 'jam',
      showsPage: true,
    });
  }
  steps.push(
    {
      id: 'radio',
      chapter: 'house',
      title: 'Radio',
      text: 'Sender aus der ganzen Welt. Such nach Name oder Richtung, speichere deine liebsten und dreh dann am Regler durch sie hindurch.',
      stage: 'pages',
      page: 'radio',
      showsPage: true,
    },
    {
      id: 'alarm',
      chapter: 'house',
      title: 'Wecker',
      text: 'Lass dich von Musik auf einem Lautsprecher wecken. Sie beginnt ganz leise und wird langsam lauter, das Handy darf dabei aus sein.',
      stage: 'pages',
      page: 'alarm',
      showsPage: true,
    },
    {
      id: 'history',
      chapter: 'you',
      title: 'Dein Jahr in Musik',
      text: 'Sonora merkt sich, was du hörst: wann, wie viel und wen am liebsten. Daraus wird dein Rückblick zum Durchtippen und Teilen.',
      stage: 'pages',
      page: 'history',
      showsPage: true,
    },
    {
      id: 'account',
      chapter: 'you',
      title: 'So, wie du es magst',
      text: 'Farbe, Logo und Aussehen des Players, die Wischgesten in Listen und kleine Spielereien stellst du hier ein. Hier verbindest du auch andere Musik-Apps.',
      stage: 'pages',
      page: 'account',
      showsPage: true,
    },
  );
  if (isAdmin && !isStandalone) {
    steps.push({
      id: 'admin',
      chapter: 'you',
      title: 'Verwaltung',
      text: 'Nur für dich als Admin: Musikordner verbinden, Leute einladen, bestimmen, wer was hören darf, und die lokale KI einrichten.',
      stage: 'pages',
      page: 'admin',
      showsPage: true,
    });
  }
  steps.push(
    {
      id: 'more',
      chapter: 'you',
      target: 'more-places',
      title: 'Alles unter „Mehr“',
      text: 'Was du eben gesehen hast, findest du hier wieder. Auch diesen Rundgang.',
      stage: 'more',
    },
    {
      id: 'end',
      chapter: 'you',
      title: 'Viel Freude damit',
      text: 'Jetzt kennst du dich aus. Leg etwas auf.',
      stage: 'pages',
      page: 'overview',
    },
  );
  return steps;
}

export interface TourChapterProgress {
  id: TourChapterId;
  title: string;
  /** Erster Schritt des Kapitels, dorthin springt ein Tipp. */
  firstIndex: number;
  /** 0 bis 1, wie viel davon schon gezeigt ist. */
  filled: number;
}

export function tourChapters(
  steps: readonly TourStep[],
  index: number,
): TourChapterProgress[] {
  return TOUR_CHAPTERS.flatMap(({ id, title }) => {
    const firstIndex = steps.findIndex((step) => step.chapter === id);
    if (firstIndex < 0) return [];
    const count = steps.filter((step) => step.chapter === id).length;
    return [
      {
        id,
        title,
        firstIndex,
        filled: Math.min(1, Math.max(0, (index - firstIndex + 1) / count)),
      },
    ];
  });
}

export interface Box {
  left: number;
  top: number;
  width: number;
  height: number;
}

const CARD_GAP = 16;
const EDGE = 12;

/** Karte über oder unter das gezeigte Element, immer ganz im Bild. */
export function placeCard(
  target: Box | null,
  card: { width: number; height: number },
  view: { width: number; height: number },
): { left: number; top: number } {
  const maxLeft = Math.max(EDGE, view.width - card.width - EDGE);
  const maxTop = Math.max(EDGE, view.height - card.height - EDGE);
  if (!target) {
    return {
      left: Math.max(EDGE, (view.width - card.width) / 2),
      top: Math.max(EDGE, (view.height - card.height) / 2),
    };
  }
  const left = Math.min(
    maxLeft,
    Math.max(EDGE, target.left + target.width / 2 - card.width / 2),
  );
  const spaceAbove = target.top;
  const spaceBelow = view.height - target.top - target.height;
  const top =
    spaceBelow >= spaceAbove
      ? target.top + target.height + CARD_GAP
      : target.top - card.height - CARD_GAP;
  return { left, top: Math.min(maxTop, Math.max(EDGE, top)) };
}

/** Karte unten, damit darüber die ganze Seite zu sehen ist. */
export function placeCardBelowPage(
  card: { width: number; height: number },
  view: { width: number; height: number },
): { left: number; top: number } {
  return {
    left: Math.max(EDGE, (view.width - card.width) / 2),
    top: Math.max(EDGE, view.height - card.height - EDGE),
  };
}

const TOUR_KEY = 'sonora.tour.v1';
type TourStorage = Pick<Storage, 'getItem' | 'setItem'>;

function seenUsers(storage: TourStorage): string[] {
  try {
    const parsed: unknown = JSON.parse(storage.getItem(TOUR_KEY) ?? '[]');
    return Array.isArray(parsed)
      ? parsed.filter((id): id is string => typeof id === 'string')
      : [];
  } catch {
    return [];
  }
}

/** Ohne Speicher käme der Rundgang bei jedem Start wieder, dann lieber nie. */
export function hasSeenTour(
  userId: string,
  storage: TourStorage | null,
): boolean {
  return storage === null || seenUsers(storage).includes(userId);
}

export function markTourSeen(
  userId: string,
  storage: TourStorage | null,
): void {
  if (!storage || hasSeenTour(userId, storage)) return;
  try {
    storage.setItem(
      TOUR_KEY,
      JSON.stringify([...seenUsers(storage), userId].slice(-20)),
    );
  } catch {
    // Speicher voll oder gesperrt: Der Rundgang erscheint dann noch einmal.
  }
}

export function tourStorage(): TourStorage | null {
  try {
    return typeof window === 'undefined' ? null : window.localStorage;
  } catch {
    return null;
  }
}
