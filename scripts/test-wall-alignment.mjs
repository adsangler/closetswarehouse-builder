import test from 'node:test';
import assert from 'node:assert/strict';
import { getReachInStart, getAlignedStart, getWallAlignment } from '../src/wallAlignment.js';
import { encodePlanPayload, decodePlanPayload } from '../src/planUrls.js';

for (const wall of ['back', 'left', 'right', 'leftReturn', 'rightReturn']) {
  test(wall + ' aligns within the usable span as viewed from inside', () => {
    const original = ['left', 'leftReturn'].includes(wall) ? 'right' : 'left';
    assert.equal(getWallAlignment({}, wall), original);
    for (const side of ['left', 'center', 'right']) {
      const room = { wallAlignments: { [wall]: side } };
      const expected = side === 'center' ? 32.875 : original === side ? 28 : 37.75;
      assert.equal(getAlignedStart(room, wall, 28, 60, 50.25), expected);
      for (const length of [0, 60, 70]) assert.equal(getAlignedStart(room, wall, 28, 60, length), 28);
    }
  });
}

test('plan links retain independent wall choices', () => {
  const room = { wallAlignments: { back: 'center', left: 'left', rightReturn: 'right' } };
  assert.deepEqual(decodePlanPayload(encodePlanPayload({ room })).room, room);
});

test('reach-in placement keeps older links centered and handles overflow', () => {
  assert.equal(getReachInStart(96, 50.25), 22.875);
  for (const [alignment, start] of [['left', 0], ['center', 22.875], ['right', 45.75]]) {
    const saved = decodePlanPayload(encodePlanPayload({ planDetails: { alignment } }));
    assert.equal(getReachInStart(96, 50.25, saved.planDetails.alignment), start);
    assert.equal(getReachInStart(48, 50.25, alignment), 0);
  }
});
