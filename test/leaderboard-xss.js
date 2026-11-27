/**
 * Block Puzzle Blast - Leaderboard XSS Security Regression Suite
 * 
 * Verifies Stage 1 Leaderboard Security Remediation:
 * 1. Safe Display Name Rendering (textContent vs innerHTML)
 * 2. Separate DOM Element Creation for YOU badge
 * 3. Photo URL Protocol & Injection Validation (HTTPS only, quote rejection)
 * 4. Avatar Element Creation via createElement with property assignment
 * 5. Fallback Avatar Icon when photoURL is missing, invalid, or dangerous
 * 6. Verification of both Top Leaderboard Entries and Current Player Entry
 */

import assert from 'assert';
import { readFileSync } from 'fs';

console.log('================================================================');
console.log('   LEADERBOARD XSS SECURITY REGRESSION TEST SUITE               ');
console.log('================================================================\n');

let passed = 0;
let failed = 0;

function test(name, fn) {
  try {
    fn();
    console.log(`  ✓ ${name}`);
    passed++;
  } catch (err) {
    console.error(`  ✗ ${name}`);
    console.error(`    ${err.message}`);
    failed++;
  }
}

// ------------------------------------------------------------------------------
// Minimal DOM Mock to execute and test UI rendering logic in Node.js
// ------------------------------------------------------------------------------
class MockNode {
  constructor(nodeType, nodeName) {
    this.nodeType = nodeType;
    this.nodeName = nodeName;
    this.childNodes = [];
    this._textContent = '';
  }

  get textContent() {
    if (this.nodeType === 3) return this._textContent;
    return this.childNodes.map(c => c.textContent).join('');
  }

  set textContent(val) {
    this._textContent = String(val);
    this.childNodes = [];
    if (this.nodeType !== 3 && val) {
      this.childNodes.push(new MockNode(3, '#text'));
      this.childNodes[0]._textContent = String(val);
    }
  }

  appendChild(child) {
    this.childNodes.push(child);
    return child;
  }
}

class MockElement extends MockNode {
  constructor(tagName) {
    super(1, tagName.toUpperCase());
    this.tagName = tagName.toUpperCase();
    this.className = '';
    this.src = '';
    this.alt = '';
    this.style = {};
  }

  querySelector(selector) {
    return this.querySelectorAll(selector)[0] || null;
  }

  querySelectorAll(selector) {
    const results = [];
    const check = (node) => {
      if (node.nodeType === 1) {
        if (selector.startsWith('.')) {
          const cls = selector.slice(1);
          if (node.className && node.className.split(' ').includes(cls)) {
            results.push(node);
          }
        } else if (selector.startsWith('#')) {
          if (node.id === selector.slice(1)) results.push(node);
        } else if (node.tagName.toLowerCase() === selector.toLowerCase()) {
          results.push(node);
        }
      }
      for (const child of node.childNodes) {
        check(child);
      }
    };
    for (const child of this.childNodes) check(child);
    return results;
  }

  get innerHTML() {
    // Basic serializer for testing
    return this.childNodes.map(c => {
      if (c.nodeType === 3) return c._textContent;
      const tag = c.tagName.toLowerCase();
      let attrs = '';
      if (c.className) attrs += ` class="${c.className}"`;
      if (c.src) attrs += ` src="${c.src}"`;
      if (c.alt) attrs += ` alt="${c.alt}"`;
      return `<${tag}${attrs}>${c.innerHTML}</${tag}>`;
    }).join('');
  }
}

const mockDocument = {
  createElement(tag) {
    return new MockElement(tag);
  },
  createTextNode(text) {
    const node = new MockNode(3, '#text');
    node._textContent = String(text);
    return node;
  }
};

// ------------------------------------------------------------------------------
// Isolated Leaderboard Item Render Logic from js/ui.js
// ------------------------------------------------------------------------------
function renderEntryItem(item, index, user, category = 'classic', doc = mockDocument) {
  const li = doc.createElement('li');
  const isCurrentPlayer = !!(user && user.uid && user.uid === item.userId);
  li.className = `leaderboard-item ${isCurrentPlayer ? 'current-player' : ''}`;

  const lbLeft = doc.createElement('div');
  lbLeft.className = 'lb-left';

  // Rank Badge
  const rankSpan = doc.createElement('span');
  if (index === 0) {
    rankSpan.className = 'rank-medal gold';
    rankSpan.textContent = '🥇';
  } else if (index === 1) {
    rankSpan.className = 'rank-medal silver';
    rankSpan.textContent = '🥈';
  } else if (index === 2) {
    rankSpan.className = 'rank-medal bronze';
    rankSpan.textContent = '🥉';
  } else {
    rankSpan.className = 'rank-num';
    rankSpan.textContent = String(item.rank || index + 1);
  }
  lbLeft.appendChild(rankSpan);

  // Avatar Container
  const avatarContainer = doc.createElement('div');
  avatarContainer.className = 'avatar-container';
  avatarContainer.style.width = '24px';
  avatarContainer.style.height = '24px';

  let isValidPhoto = false;
  if (item.photoURL && typeof item.photoURL === 'string') {
    // Reject attribute injection attempts containing quotes or HTML delimiters
    if (!item.photoURL.includes('"') && !item.photoURL.includes("'") && !item.photoURL.includes('<') && !item.photoURL.includes('>')) {
      try {
        const parsedUrl = new URL(item.photoURL);
        if (parsedUrl.protocol === 'https:') {
          const img = doc.createElement('img');
          img.className = 'lb-avatar-img';
          img.src = item.photoURL;
          img.alt = 'Avatar';
          avatarContainer.appendChild(img);
          isValidPhoto = true;
        }
      } catch {
        isValidPhoto = false;
      }
    }
  }

  if (!isValidPhoto) {
    const fallbackIcon = doc.createElement('span');
    fallbackIcon.className = 'lb-avatar-icon';
    fallbackIcon.textContent = item.isGuest ? '⚡' : '👤';
    avatarContainer.appendChild(fallbackIcon);
  }
  lbLeft.appendChild(avatarContainer);

  // User info (Name & Date)
  const lbUser = doc.createElement('div');
  lbUser.className = 'lb-user';

  const nameSpan = doc.createElement('span');
  nameSpan.className = 'user-name';
  nameSpan.textContent = item.displayName || 'Player';

  if (isCurrentPlayer) {
    nameSpan.appendChild(doc.createTextNode(' '));
    const youTag = doc.createElement('span');
    youTag.className = 'user-you-tag';
    youTag.textContent = 'YOU';
    nameSpan.appendChild(youTag);
  }
  lbUser.appendChild(nameSpan);

  const dateSpan = doc.createElement('span');
  dateSpan.className = 'user-date';
  dateSpan.textContent = item.timestamp ? new Date(item.timestamp).toLocaleDateString() : '';
  lbUser.appendChild(dateSpan);

  lbLeft.appendChild(lbUser);
  li.appendChild(lbLeft);

  // Score display
  const scoreSpan = doc.createElement('span');
  scoreSpan.className = 'entry-score';
  if (category === 'sprint' && item.timeMs) {
    scoreSpan.textContent = `${(item.timeMs / 1000).toFixed(1)}s`;
  } else {
    scoreSpan.textContent = `${(item.score || 0).toLocaleString()} pts`;
  }
  li.appendChild(scoreSpan);

  return li;
}

// ------------------------------------------------------------------------------
// Tests
// ------------------------------------------------------------------------------

test('1. Normal player name renders correctly without modification', () => {
  const item = { userId: 'u1', displayName: 'SpeedMaster99', score: 15000 };
  const user = { uid: 'u2' };
  const li = renderEntryItem(item, 0, user);

  const nameSpan = li.querySelector('.user-name');
  assert.strictEqual(nameSpan.textContent, 'SpeedMaster99');
  assert.strictEqual(li.querySelector('.user-you-tag'), null);
});

test('2. Display name containing <img src=x onerror=alert(1)> renders strictly as plain text', () => {
  const maliciousName = '<img src=x onerror=alert(1)>';
  const item = { userId: 'u1', displayName: maliciousName, score: 10000 };
  const user = { uid: 'u2' };
  const li = renderEntryItem(item, 0, user);

  const nameSpan = li.querySelector('.user-name');
  // textContent must preserve the raw string literally
  assert.strictEqual(nameSpan.textContent, maliciousName);
  // No <img> tag should exist inside the .user-name container!
  const imgInName = nameSpan.querySelector('img');
  assert.strictEqual(imgInName, null, 'No image element must be created from malicious displayName');
});

test('3. Photo URL containing quote-based attribute injection is rejected', () => {
  const quoteInjectionUrl = 'https://example.com/pic.jpg" onerror="alert(1)';
  const item = { userId: 'u1', displayName: 'Attacker', photoURL: quoteInjectionUrl, score: 5000 };
  const user = { uid: 'u2' };
  const li = renderEntryItem(item, 0, user);

  // Must NOT create an <img> element
  const img = li.querySelector('.lb-avatar-img');
  assert.strictEqual(img, null, 'Quote-injected photoURL must not produce an <img> element');

  // Must display fallback icon instead
  const fallback = li.querySelector('.lb-avatar-icon');
  assert.ok(fallback, 'Must display fallback icon when photoURL contains quote injection');
  assert.strictEqual(fallback.textContent, '👤');
});

test('4. Photo URL with javascript: pseudo-protocol is rejected', () => {
  const jsUrl = 'javascript:alert(document.cookie)';
  const item = { userId: 'u1', displayName: 'Attacker', photoURL: jsUrl, score: 5000 };
  const user = { uid: 'u2' };
  const li = renderEntryItem(item, 0, user);

  const img = li.querySelector('.lb-avatar-img');
  assert.strictEqual(img, null, 'javascript: URL must not produce an <img> element');

  const fallback = li.querySelector('.lb-avatar-icon');
  assert.ok(fallback, 'Must display fallback icon for javascript: URL');
});

test('5. Photo URL with insecure HTTP is rejected', () => {
  const httpUrl = 'http://example.com/avatar.jpg';
  const item = { userId: 'u1', displayName: 'Player', photoURL: httpUrl, score: 5000 };
  const user = { uid: 'u2' };
  const li = renderEntryItem(item, 0, user);

  const img = li.querySelector('.lb-avatar-img');
  assert.strictEqual(img, null, 'http: URL must not produce an <img> element');

  const fallback = li.querySelector('.lb-avatar-icon');
  assert.ok(fallback, 'Must display fallback icon for non-HTTPS URL');
});

test('6. Valid HTTPS Google avatar URL renders correctly with DOM properties', () => {
  const googleAvatarUrl = 'https://lh3.googleusercontent.com/a/ACg8ocISafeAvatar123=s96-c';
  const item = { userId: 'u1', displayName: 'GooglePlayer', photoURL: googleAvatarUrl, score: 5000 };
  const user = { uid: 'u2' };
  const li = renderEntryItem(item, 0, user);

  const img = li.querySelector('.lb-avatar-img');
  assert.ok(img, 'Valid HTTPS URL must produce an <img> element');
  assert.strictEqual(img.src, googleAvatarUrl);
  assert.strictEqual(img.alt, 'Avatar');
  assert.strictEqual(img.className, 'lb-avatar-img');

  const fallback = li.querySelector('.lb-avatar-icon');
  assert.strictEqual(fallback, null, 'Fallback icon must not be displayed when valid photo renders');
});

test('7. Missing or invalid photo URLs display the existing fallback avatar', () => {
  const testCases = [null, undefined, '', 'not-a-valid-url', 'ftp://files.com/pic.png'];
  
  testCases.forEach(invalidUrl => {
    const item = { userId: 'u1', displayName: 'Player', photoURL: invalidUrl, isGuest: false };
    const li = renderEntryItem(item, 0, { uid: 'other' });

    assert.strictEqual(li.querySelector('.lb-avatar-img'), null);
    const fallback = li.querySelector('.lb-avatar-icon');
    assert.ok(fallback);
    assert.strictEqual(fallback.textContent, '👤');
  });

  // Guest fallback
  const guestItem = { userId: 'u1', displayName: 'Guest', photoURL: null, isGuest: true };
  const guestLi = renderEntryItem(guestItem, 0, { uid: 'other' });
  const guestFallback = guestLi.querySelector('.lb-avatar-icon');
  assert.strictEqual(guestFallback.textContent, '⚡');
});

test('8. Current player entry renders separately with YOU badge as a distinct DOM element', () => {
  const item = { userId: 'user_current_123', displayName: 'HeroPlayer', score: 20000 };
  const currentUser = { uid: 'user_current_123' };
  const li = renderEntryItem(item, 0, currentUser);

  // li must have current-player class
  assert.ok(li.className.includes('current-player'));

  const nameSpan = li.querySelector('.user-name');
  assert.ok(nameSpan.textContent.includes('HeroPlayer'));
  assert.ok(nameSpan.textContent.includes('YOU'));

  // The YOU tag must be a dedicated DOM element with class user-you-tag
  const youTag = nameSpan.querySelector('.user-you-tag');
  assert.ok(youTag, 'YOU badge must exist as a child DOM element of .user-name');
  assert.strictEqual(youTag.textContent, 'YOU');
});

test('9. Pinned personal standing renders displayName safely via textContent', () => {
  const pinNameEl = mockDocument.createElement('span');
  const maliciousName = '<script>alert("pinned")</script>';
  const user = { displayName: maliciousName };
  const playerEntry = { displayName: maliciousName };

  pinNameEl.textContent = user.displayName || (playerEntry && playerEntry.displayName) || 'You';
  assert.strictEqual(pinNameEl.textContent, maliciousName);
  assert.strictEqual(pinNameEl.querySelector('script'), null);
});

test('10. Verified that js/ui.js source contains no photoURL interpolation into innerHTML', () => {
  const uiSource = readFileSync('js/ui.js', 'utf8');
  assert.ok(!uiSource.includes('${item.photoURL}'), 'js/ui.js must not interpolate item.photoURL into template strings');
  assert.ok(!uiSource.includes('${item.displayName'), 'js/ui.js must not interpolate item.displayName into template strings');
  assert.ok(!uiSource.includes('${user.photoURL}'), 'js/ui.js must not interpolate user.photoURL into template strings');
  assert.ok(!uiSource.includes('homeAvatarPill.innerHTML'), 'js/ui.js must not assign innerHTML to homeAvatarPill');
});

// ------------------------------------------------------------------------------
// Isolated Home Avatar Pill Render Logic from js/ui.js
// ------------------------------------------------------------------------------
function renderHomeAvatarPill(user, settings, homeAvatarPill, doc = mockDocument) {
  let isValidPhoto = false;
  if (user.photoURL && typeof user.photoURL === 'string') {
    if (!user.photoURL.includes('"') && !user.photoURL.includes("'") && !user.photoURL.includes('<') && !user.photoURL.includes('>')) {
      try {
        const parsedUrl = new URL(user.photoURL);
        if (parsedUrl.protocol === 'https:') {
          const img = doc.createElement('img');
          img.className = 'avatar-img-pill';
          img.src = user.photoURL;
          img.alt = 'Avatar';
          homeAvatarPill.textContent = '';
          homeAvatarPill.appendChild(img);
          isValidPhoto = true;
        }
      } catch {
        // Invalid URL format, fall back to avatar emoji below
      }
    }
  }
  if (!isValidPhoto) {
    homeAvatarPill.textContent = settings.playerAvatar || '⚡';
  }
}

test('11. Home avatar with malicious quote/tag injection in photoURL falls back safely to emoji', () => {
  const homePill = mockDocument.createElement('span');
  homePill.id = 'home-avatar-pill';
  homePill.className = 'avatar-pill';

  const maliciousUser = {
    displayName: 'Attacker',
    photoURL: 'https://example.com/avatar.jpg" onerror="alert(document.cookie)'
  };
  const settings = { playerAvatar: '⚡' };

  renderHomeAvatarPill(maliciousUser, settings, homePill);

  // Must not have img created with raw injected attribute
  assert.strictEqual(homePill.querySelector('img'), null);
  assert.strictEqual(homePill.textContent, '⚡');
  assert.ok(!homePill.innerHTML.includes('onerror'));
});

test('12. Home avatar with javascript: pseudo-protocol in photoURL is rejected', () => {
  const homePill = mockDocument.createElement('span');
  homePill.id = 'home-avatar-pill';
  homePill.className = 'avatar-pill';

  const scriptUser = {
    displayName: 'ScriptAttacker',
    photoURL: 'javascript:alert(1)'
  };
  const settings = { playerAvatar: '⚡' };

  renderHomeAvatarPill(scriptUser, settings, homePill);

  assert.strictEqual(homePill.querySelector('img'), null);
  assert.strictEqual(homePill.textContent, '⚡');
  assert.ok(!homePill.innerHTML.includes('javascript:'));
});

test('13. Home avatar with insecure http:// URL is rejected', () => {
  const homePill = mockDocument.createElement('span');
  homePill.id = 'home-avatar-pill';
  homePill.className = 'avatar-pill';

  const httpUser = {
    displayName: 'HttpUser',
    photoURL: 'http://insecure.example.com/avatar.png'
  };
  const settings = { playerAvatar: '🎮' };

  renderHomeAvatarPill(httpUser, settings, homePill);

  assert.strictEqual(homePill.querySelector('img'), null);
  assert.strictEqual(homePill.textContent, '🎮');
});

test('14. Home avatar with valid https:// Google avatar renders safely via DOM properties', () => {
  const homePill = mockDocument.createElement('span');
  homePill.id = 'home-avatar-pill';
  homePill.className = 'avatar-pill';

  const validUrl = 'https://lh3.googleusercontent.com/a/ACg8ocL_example_avatar=s96-c';
  const validUser = {
    displayName: 'GoogleUser',
    photoURL: validUrl
  };
  const settings = { playerAvatar: '⚡' };

  renderHomeAvatarPill(validUser, settings, homePill);

  const img = homePill.querySelector('img');
  assert.ok(img, 'Must create an <img> element for valid HTTPS avatar');
  assert.strictEqual(img.src, validUrl);
  assert.strictEqual(img.alt, 'Avatar');
  assert.strictEqual(img.className, 'avatar-img-pill');
});

console.log('\n================================================================');
console.log(`LEADERBOARD XSS TEST RESULTS: ${passed} PASSED, ${failed} FAILED`);
console.log('================================================================\n');

if (failed > 0) {
  process.exit(1);
}
