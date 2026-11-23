/**
 * Block Puzzle Blast - Tetromino Definitions, SRS (Super Rotation System),
 * Counter-Clockwise Rotations, Wall Kicks, and Seeded / Fair 7-Bag Randomizer.
 */

export const TETROMINOES = {
  I: {
    name: 'I',
    color: 'color-blue',
    hex: '#438CFF',
    rotations: [
      [[0, 1], [1, 1], [2, 1], [3, 1]], // State 0 (Horizontal)
      [[2, 0], [2, 1], [2, 2], [2, 3]], // State 1 (Vertical)
      [[0, 2], [1, 2], [2, 2], [3, 2]], // State 2
      [[1, 0], [1, 1], [1, 2], [1, 3]]  // State 3
    ],
    spawnX: 3,
    spawnY: 0
  },
  O: {
    name: 'O',
    color: 'color-yellow',
    hex: '#FFD45C',
    rotations: [
      [[1, 0], [2, 0], [1, 1], [2, 1]],
      [[1, 0], [2, 0], [1, 1], [2, 1]],
      [[1, 0], [2, 0], [1, 1], [2, 1]],
      [[1, 0], [2, 0], [1, 1], [2, 1]]
    ],
    spawnX: 3,
    spawnY: 0
  },
  T: {
    name: 'T',
    color: 'color-purple',
    hex: '#9B72F2',
    rotations: [
      [[1, 0], [0, 1], [1, 1], [2, 1]], // Pointing up
      [[1, 0], [1, 1], [2, 1], [1, 2]], // Pointing right
      [[0, 1], [1, 1], [2, 1], [1, 2]], // Pointing down
      [[1, 0], [0, 1], [1, 1], [1, 2]]  // Pointing left
    ],
    spawnX: 3,
    spawnY: 0
  },
  L: {
    name: 'L',
    color: 'color-orange',
    hex: '#FF984F',
    rotations: [
      [[2, 0], [0, 1], [1, 1], [2, 1]],
      [[1, 0], [1, 1], [1, 2], [2, 2]],
      [[0, 1], [1, 1], [2, 1], [0, 2]],
      [[0, 0], [1, 0], [1, 1], [1, 2]]
    ],
    spawnX: 3,
    spawnY: 0
  },
  J: {
    name: 'J',
    color: 'color-pink',
    hex: '#F47CC8',
    rotations: [
      [[0, 0], [0, 1], [1, 1], [2, 1]],
      [[1, 0], [2, 0], [1, 1], [1, 2]],
      [[0, 1], [1, 1], [2, 1], [2, 2]],
      [[1, 0], [1, 1], [0, 2], [1, 2]]
    ],
    spawnX: 3,
    spawnY: 0
  },
  S: {
    name: 'S',
    color: 'color-mint',
    hex: '#42D6AE',
    rotations: [
      [[1, 0], [2, 0], [0, 1], [1, 1]],
      [[1, 0], [1, 1], [2, 1], [2, 2]],
      [[1, 1], [2, 1], [0, 2], [1, 2]],
      [[0, 0], [0, 1], [1, 1], [1, 2]]
    ],
    spawnX: 3,
    spawnY: 0
  },
  Z: {
    name: 'Z',
    color: 'color-coral',
    hex: '#FF657A',
    rotations: [
      [[0, 0], [1, 0], [1, 1], [2, 1]],
      [[2, 0], [1, 1], [2, 1], [1, 2]],
      [[1, 1], [2, 1], [2, 2], [1, 2]],
      [[1, 0], [0, 1], [1, 1], [0, 2]]
    ],
    spawnX: 3,
    spawnY: 0
  }
};

/**
 * Standard SRS Wall Kick Data (J, L, S, T, Z)
 */
const JLSTZ_WALL_KICKS = {
  // Clockwise
  '0->1': [[0, 0], [-1, 0], [-1, -1], [0, 2], [-1, 2]],
  '1->2': [[0, 0], [1, 0], [1, 1], [0, -2], [1, -2]],
  '2->3': [[0, 0], [1, 0], [1, -1], [0, 2], [1, 2]],
  '3->0': [[0, 0], [-1, 0], [-1, 1], [0, -2], [-1, -2]],
  // Counter-Clockwise
  '0->3': [[0, 0], [1, 0], [1, -1], [0, 2], [1, 2]],
  '3->2': [[0, 0], [-1, 0], [-1, 1], [0, -2], [-1, -2]],
  '2->1': [[0, 0], [-1, 0], [-1, -1], [0, 2], [-1, 2]],
  '1->0': [[0, 0], [1, 0], [1, 1], [0, -2], [1, -2]]
};

/**
 * Standard SRS Wall Kick Data for I piece
 */
const I_WALL_KICKS = {
  // Clockwise
  '0->1': [[0, 0], [-2, 0], [1, 0], [-2, 1], [1, -2]],
  '1->2': [[0, 0], [-1, 0], [2, 0], [-1, -2], [2, 1]],
  '2->3': [[0, 0], [2, 0], [-1, 0], [2, -1], [-1, 2]],
  '3->0': [[0, 0], [1, 0], [-2, 0], [1, 2], [-2, -1]],
  // Counter-Clockwise
  '0->3': [[0, 0], [-1, 0], [2, 0], [-1, -2], [2, 1]],
  '3->2': [[0, 0], [-2, 0], [1, 0], [-2, 1], [1, -2]],
  '2->1': [[0, 0], [1, 0], [-2, 0], [1, 2], [-2, -1]],
  '1->0': [[0, 0], [2, 0], [-1, 0], [2, -1], [-1, 2]]
};

/**
 * Returns wall kick offsets for rotating between two states.
 */
export function getWallKicks(pieceType, fromRotation, toRotation) {
  if (pieceType === 'O') {
    return [[0, 0]];
  }
  const key = `${fromRotation}->${toRotation}`;
  if (pieceType === 'I') {
    return I_WALL_KICKS[key] || [[0, 0]];
  }
  return JLSTZ_WALL_KICKS[key] || [[0, 0]];
}

/**
 * Simple Mulberry32 seeded pseudo-random number generator
 */
function createSeededRNG(seedString) {
  let h = 1779033703 ^ seedString.length;
  for (let i = 0; i < seedString.length; i++) {
    h = Math.imul(h ^ seedString.charCodeAt(i), 3432918353);
    h = h << 13 | h >>> 19;
  }
  return function() {
    h = Math.imul(h ^ (h >>> 16), 2246822507);
    h = Math.imul(h ^ (h >>> 13), 3266489909);
    return ((h ^= h >>> 16) >>> 0) / 4294967296;
  };
}

/**
 * Fair 7-Bag Randomizer
 * Generates batches of all 7 tetrominoes in random order.
 * Can be seeded for deterministic runs (Daily Challenge).
 */
export class BagRandomizer {
  constructor(seed = null) {
    this.bag = [];
    this.types = ['I', 'O', 'T', 'L', 'J', 'S', 'Z'];
    this.seed = seed;
    this.rng = seed ? createSeededRNG(String(seed)) : Math.random;
  }

  setSeed(seed) {
    this.seed = seed;
    this.rng = seed ? createSeededRNG(String(seed)) : Math.random;
    this.reset();
  }

  reset() {
    this.bag = [];
  }

  fillBag() {
    const fresh = [...this.types];
    // Fisher-Yates shuffle with selected RNG
    for (let i = fresh.length - 1; i > 0; i--) {
      const j = Math.floor(this.rng() * (i + 1));
      [fresh[i], fresh[j]] = [fresh[j], fresh[i]];
    }
    this.bag.push(...fresh);
  }

  nextPiece() {
    if (this.bag.length <= 7) {
      this.fillBag();
    }
    const type = this.bag.shift();
    return createTetrominoInstance(type);
  }

  peekNextPieces(count = 3) {
    while (this.bag.length < count + 7) {
      this.fillBag();
    }
    return this.bag.slice(0, count).map(type => TETROMINOES[type]);
  }
}

/**
 * Creates an active instance of a tetromino.
 */
export function createTetrominoInstance(type) {
  const def = TETROMINOES[type];
  if (!def) return null;

  return {
    type: def.name,
    color: def.color,
    hex: def.hex,
    rotation: 0,
    x: def.spawnX,
    y: def.spawnY,
    rotations: def.rotations,
    // Returns absolute grid coordinates [x, y] for current or specified rotation
    getBlocks(posX = this.x, posY = this.y, rot = this.rotation) {
      const shape = this.rotations[rot];
      return shape.map(([bx, by]) => [posX + bx, posY + by]);
    }
  };
}
