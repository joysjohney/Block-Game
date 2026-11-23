/**
 * Block Puzzle Blast - 10x20 Matrix Board Engine
 * Manages the traditional 10-column x 20-row game grid,
 * collision detection, piece locking, ghost piece calculation, row clears,
 * and standard 3-corner T-Spin detection (Full vs Mini).
 */

export const BOARD_COLS = 10;
export const BOARD_ROWS = 20;

export class TetrisBoard {
  constructor() {
    this.cols = BOARD_COLS;
    this.rows = BOARD_ROWS;
    this.grid = this.createEmptyGrid();
  }

  createEmptyGrid() {
    return Array.from({ length: this.rows }, () => new Array(this.cols).fill(null));
  }

  reset() {
    this.grid = this.createEmptyGrid();
  }

  getCell(r, c) {
    if (r < 0 || r >= this.rows || c < 0 || c >= this.cols) return null;
    return this.grid[r][c];
  }

  /**
   * Checks whether a cell coordinate is occupied either by an obstacle/locked block
   * or by the matrix boundary (wall or floor).
   */
  isOccupied(x, y) {
    if (x < 0 || x >= this.cols || y >= this.rows) return true;
    if (y < 0) return false; // Above ceiling is not occupied
    return this.grid[y][x] !== null;
  }

  /**
   * Checks whether a piece can occupy the given board position and rotation.
   */
  canPlace(piece, x, y, rotation = piece.rotation) {
    if (!piece) return false;
    const blocks = piece.getBlocks(x, y, rotation);

    for (let i = 0; i < blocks.length; i++) {
      const [bx, by] = blocks[i];

      // Check walls and floor
      if (bx < 0 || bx >= this.cols || by >= this.rows) {
        return false;
      }

      // Negative by is permitted only above the ceiling for spawns
      if (by < 0) {
        continue;
      }

      // Check collision with already locked blocks
      if (this.grid[by][bx] !== null) {
        return false;
      }
    }

    return true;
  }

  /**
   * Calculates the ghost landing position (hard-drop projection).
   */
  getGhostPosition(piece) {
    if (!piece) return piece.y;
    let ghostY = piece.y;

    while (this.canPlace(piece, piece.x, ghostY + 1, piece.rotation)) {
      ghostY++;
    }

    return ghostY;
  }

  /**
   * Standard 3-Corner T-Spin Detection
   * Evaluates if the T piece locked after a rotation in a confined slot.
   */
  checkTSpin(piece, lastActionWasRotate) {
    if (!piece || piece.type !== 'T' || !lastActionWasRotate) {
      return { isTSpin: false, isMini: false };
    }

    const px = piece.x;
    const py = piece.y;

    // The 4 diagonal corners of the 3x3 bounding box around T center (px+1, py+1)
    const tl = this.isOccupied(px + 0, py + 0);
    const tr = this.isOccupied(px + 2, py + 0);
    const bl = this.isOccupied(px + 0, py + 2);
    const br = this.isOccupied(px + 2, py + 2);

    const cornersOccupied = (tl ? 1 : 0) + (tr ? 1 : 0) + (bl ? 1 : 0) + (br ? 1 : 0);

    // Standard Tetris Guideline rule: At least 3 of 4 diagonal corners must be occupied
    if (cornersOccupied < 3) {
      return { isTSpin: false, isMini: false };
    }

    // Determine front two corners based on T rotation pointing direction
    // Rotation 0: Pointing UP    -> Front corners are TL and TR
    // Rotation 1: Pointing RIGHT -> Front corners are TR and BR
    // Rotation 2: Pointing DOWN  -> Front corners are BL and BR
    // Rotation 3: Pointing LEFT  -> Front corners are TL and BL
    let frontOccupied = 0;
    switch (piece.rotation) {
      case 0: frontOccupied = (tl ? 1 : 0) + (tr ? 1 : 0); break;
      case 1: frontOccupied = (tr ? 1 : 0) + (br ? 1 : 0); break;
      case 2: frontOccupied = (bl ? 1 : 0) + (br ? 1 : 0); break;
      case 3: frontOccupied = (tl ? 1 : 0) + (bl ? 1 : 0); break;
    }

    const isMini = (frontOccupied < 2);
    return { isTSpin: true, isMini };
  }

  /**
   * Locks the active tetromino permanently into the grid.
   * Returns array of locked block coordinates.
   */
  lockPiece(piece) {
    const lockedBlocks = [];
    const blocks = piece.getBlocks();

    for (let i = 0; i < blocks.length; i++) {
      const [bx, by] = blocks[i];
      if (by >= 0 && by < this.rows && bx >= 0 && bx < this.cols) {
        this.grid[by][bx] = piece.color;
        lockedBlocks.push({ x: bx, y: by, color: piece.color });
      }
    }

    return lockedBlocks;
  }

  /**
   * Checks whether the entire board matrix is completely empty (no locked blocks).
   * Used for Perfect Clear (All Clear) detection.
   */
  isBoardEmpty() {
    for (let r = 0; r < this.rows; r++) {
      for (let c = 0; c < this.cols; c++) {
        if (this.grid[r][c] !== null) return false;
      }
    }
    return true;
  }

  /**
   * Finds all completed horizontal rows (all 10 cells filled).
   */
  findCompletedLines() {
    const fullRows = [];
    for (let r = 0; r < this.rows; r++) {
      let isComplete = true;
      for (let c = 0; c < this.cols; c++) {
        if (this.grid[r][c] === null) {
          isComplete = false;
          break;
        }
      }
      if (isComplete) {
        fullRows.push(r);
      }
    }
    return fullRows;
  }

  /**
   * Clears the completed rows and slides down the rows above them.
   */
  clearLines(rowsToClear) {
    if (!rowsToClear || rowsToClear.length === 0) return 0;

    // Filter out full rows
    const remainingRows = this.grid.filter((_, index) => !rowsToClear.includes(index));
    const linesCleared = rowsToClear.length;

    // Insert new empty rows at the top
    const newEmptyRows = Array.from({ length: linesCleared }, () => new Array(this.cols).fill(null));
    this.grid = [...newEmptyRows, ...remainingRows];

    return linesCleared;
  }
}
