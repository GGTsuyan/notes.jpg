import { randomUUID } from 'node:crypto';

/**
 * The waiting line for reading notes (D108). People take a place, ask every couple of seconds
 * whether it is their turn, and send their photos only then, so waiting costs almost no memory.
 *
 * Everything lives in this process and nothing in a place says what will be uploaded. There are no
 * timers: the line moves whenever somebody asks, joins, finishes or leaves.
 */
export interface LineOptions {
  /** Uploads worked on at once. */
  slots: number;
  /** Declared bytes of all uploads being worked on. One upload alone is always let in. */
  maxBytes: number;
  /** People waiting; more are told that it is very busy. */
  maxWaiting: number;
  /** Places one network can hold, so that nobody can fill the line alone. */
  maxPerNetwork?: number;
  /** Reads the outside readers can start right now (default: no limit), see `ai/pace.ts`. */
  room?: () => number;
  /** Milliseconds until the outside readers can start the nth read from now. */
  opensInMs?: (nth: number) => number;
  clock?: () => number;
}

/** An unused turn goes to the next person after this. */
export const TURN_MS = 20_000;
/** The app asks every 2 s. Someone not heard from for this long is passed over, not removed. */
export const ASLEEP_AFTER_MS = 8_000;
/** A sleeping phone keeps its place this long. */
export const KEEP_PLACE_MS = 120_000;
/** Turns one place can let go unused. */
const MAX_MISSED_TURNS = 2;
/** Assumed until real reads were measured. */
const FIRST_GUESS_MS = { outside: 12_000, builtIn: 45_000 };
const REMEMBERED_READS = 12;

type Kind = keyof typeof FIRST_GUESS_MS;

interface Place {
  id: string;
  network: string;
  bytes: number;
  lastSeen: number;
  state: 'waiting' | 'ready' | 'reading';
  /** When its turn or its reading started. */
  since: number;
  missed: number;
  /** Has it asked an outside reader yet? Until then it counts against their room. */
  started: boolean;
  /** Set once the built-in reader has the upload: uploads before it there, 0 = its turn. */
  builtIn?: number;
}

export type PlaceStatus =
  | { state: 'waiting'; position: number; waitSeconds: number }
  | { state: 'ready' }
  /** `ahead`: only when the built-in reader has the upload. */
  | { state: 'reading'; ahead?: number; waitSeconds?: number };

/** One upload being worked on. */
export interface Visit {
  /** An outside reader is about to be asked. */
  started(): void;
  /** The built-in reader has the upload, with this many before it. */
  builtIn(ahead: number): void;
  /** Frees the slot (safe to call twice). `ok`: somebody read it, so its time counts. */
  done(ok: boolean): void;
}

export class WaitingLine {
  /** Waiting and called people, in order of arrival. */
  private line: Place[] = [];
  private readonly reading = new Set<Place>();
  private readonly times: Record<Kind, number[]> = { outside: [], builtIn: [] };
  /** The built-in reader did the last read, so the outside ones are probably still unavailable. */
  private builtInOnly = false;
  private readonly clock: () => number;

  constructor(private readonly options: LineOptions) {
    this.clock = options.clock ?? (() => performance.now());
  }

  get waiting(): number {
    return this.line.length;
  }

  get active(): number {
    return this.reading.size;
  }

  /** A new place, or null when the line is full. */
  join(network: string, bytes: number): { id: string; status: PlaceStatus } | null {
    this.move();
    const mine = this.line.filter((p) => p.network === network).length;
    if (this.line.length >= this.options.maxWaiting) return null;
    if (mine >= (this.options.maxPerNetwork ?? Infinity)) return null;
    const now = this.clock();
    const place: Place = {
      id: randomUUID(),
      network,
      bytes,
      lastSeen: now,
      state: 'waiting',
      since: now,
      missed: 0,
      started: false,
    };
    this.line.push(place);
    this.move();
    return { id: place.id, status: this.statusOf(place) };
  }

  /** Where a place is now, or null when it is unknown (used, expired, or the server restarted). */
  ask(id: string): PlaceStatus | null {
    // Being asked about is what wakes a place up, so it comes before the line moves.
    const place = this.find(id);
    if (place && this.clock() - place.lastSeen < KEEP_PLACE_MS) place.lastSeen = this.clock();
    this.move();
    return place && this.find(id) ? this.statusOf(place) : null;
  }

  /** Gives a place up. An upload that is being read is stopped by its own connection. */
  leave(id: string): void {
    this.line = this.line.filter((p) => p.id !== id);
    this.move();
  }

  isReady(id: string | undefined): boolean {
    this.move();
    return id !== undefined && this.line.some((p) => p.id === id && p.state === 'ready');
  }

  /**
   * Starts an upload, or null when there is no room. With a place whose turn it is this always
   * works unless the upload is larger than announced; without one, only while a slot is free.
   */
  enter(id: string | undefined, bytes: number): Visit | null {
    this.move();
    const now = this.clock();
    let place = id === undefined ? undefined : this.line.find((p) => p.id === id);
    if (place?.state === 'ready') {
      if (bytes > place.bytes && !this.fits(bytes - place.bytes, place)) return null;
      this.line = this.line.filter((p) => p !== place);
    } else {
      // A turn that ran out a moment ago, or an older tab that knows nothing of the line.
      if (!this.hasRoom(bytes)) return null;
      if (place) this.line = this.line.filter((p) => p !== place);
      place = {
        id: place?.id ?? randomUUID(),
        network: '',
        bytes,
        lastSeen: now,
        state: 'reading',
        since: now,
        missed: 0,
        started: false,
      };
    }
    const visit = place;
    visit.state = 'reading';
    visit.since = now;
    visit.bytes = bytes;
    this.reading.add(visit);
    return {
      started: () => {
        visit.started = true;
      },
      builtIn: (ahead) => {
        visit.started = true;
        // Its own reading time starts with its turn.
        if (ahead === 0 && visit.builtIn !== 0) visit.since = this.clock();
        visit.builtIn = ahead;
      },
      done: (ok) => {
        if (!this.reading.delete(visit)) return;
        if (ok) {
          const kind: Kind = visit.builtIn === undefined ? 'outside' : 'builtIn';
          this.builtInOnly = kind === 'builtIn';
          const times = this.times[kind];
          times.push(this.clock() - visit.since);
          if (times.length > REMEMBERED_READS) times.shift();
        }
        this.move();
      },
    };
  }

  private find(id: string): Place | undefined {
    return this.line.find((p) => p.id === id) ?? [...this.reading].find((p) => p.id === id);
  }

  private called(): Place[] {
    return this.line.filter((p) => p.state === 'ready');
  }

  private fits(bytes: number, except?: Place): boolean {
    const others = [...this.reading, ...this.called()].filter((p) => p !== except);
    if (others.length === 0) return true;
    const total = others.reduce((n, p) => n + p.bytes, 0) + (except?.bytes ?? 0);
    return total + bytes <= this.options.maxBytes;
  }

  /**
   * One upload at a time while the outside readers seem to be away: the built-in one can only
   * read one, and more uploads would only wait there instead of here.
   */
  private slots(): number {
    return this.builtInOnly ? 1 : this.options.slots;
  }

  private hasRoom(bytes: number): boolean {
    const called = this.called().length;
    const inside = [...this.reading];
    if (inside.some((p) => p.builtIn !== undefined)) return false;
    if (inside.length + called >= this.slots()) return false;
    const unstarted = called + inside.filter((p) => !p.started).length;
    if ((this.options.room?.() ?? Infinity) <= unstarted) return false;
    return this.fits(bytes);
  }

  /** Takes back unused turns, forgets people who are gone, and calls the next ones. */
  private move(): void {
    const now = this.clock();
    for (const place of this.line) {
      if (place.state === 'ready' && now - place.since >= TURN_MS) {
        place.state = 'waiting';
        place.missed += 1;
      }
    }
    this.line = this.line.filter(
      (p) => now - p.lastSeen < KEEP_PLACE_MS && p.missed < MAX_MISSED_TURNS,
    );
    for (const place of this.line) {
      if (place.state === 'ready' || !this.awake(place)) continue;
      if (!this.hasRoom(place.bytes)) return;
      place.state = 'ready';
      place.since = now;
    }
  }

  private awake(place: Place): boolean {
    return this.clock() - place.lastSeen < ASLEEP_AFTER_MS;
  }

  private statusOf(place: Place): PlaceStatus {
    if (place.state === 'ready') return { state: 'ready' };
    if (place.state === 'reading') {
      if (place.builtIn === undefined) return { state: 'reading' };
      const left = Math.max(0, this.usual('builtIn') - this.builtInElapsed());
      return {
        state: 'reading',
        ahead: place.builtIn,
        waitSeconds:
          place.builtIn === 0
            ? 0
            : Math.ceil((left + (place.builtIn - 1) * this.usual('builtIn')) / 1000),
      };
    }
    const waiting = this.line.filter(
      (p) => p.state === 'waiting' && (p === place || this.awake(p)),
    );
    const position = waiting.indexOf(place) + 1;
    return { state: 'waiting', position, waitSeconds: Math.ceil(this.waitMs(position) / 1000) };
  }

  /** How long reads really took lately: their average. */
  private usual(kind: Kind): number {
    const times = this.times[kind];
    if (times.length === 0) return FIRST_GUESS_MS[kind];
    return times.reduce((n, t) => n + t, 0) / times.length;
  }

  private builtInElapsed(): number {
    const working = [...this.reading].find((p) => p.builtIn === 0);
    return working ? this.clock() - working.since : 0;
  }

  /** Plays the line forward with the usual reading time. */
  private waitMs(position: number): number {
    const now = this.clock();
    const inBuiltIn = [...this.reading].filter((p) => p.builtIn !== undefined);
    const oneByOne = this.builtInOnly || inBuiltIn.length > 0;
    const each = this.usual(oneByOne ? 'builtIn' : 'outside');
    let free: number[];
    if (oneByOne) {
      const others = this.reading.size + this.called().length;
      free = [Math.max(0, others * each - this.builtInElapsed())];
    } else {
      free = [...this.reading].map((p) => Math.max(1_000, each - (now - p.since)));
      free.push(...this.called().map(() => each));
      while (free.length < this.options.slots) free.push(0);
    }
    let wait = 0;
    for (let i = 0; i < position; i++) {
      free.sort((a, b) => a - b);
      wait = free.shift()!;
      free.push(wait + each);
    }
    const unstarted = this.called().length + [...this.reading].filter((p) => !p.started).length;
    const opens = oneByOne ? 0 : (this.options.opensInMs?.(unstarted + position) ?? 0);
    return Math.max(wait, opens);
  }
}
