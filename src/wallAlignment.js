export function getWallAlignment(room, wall) {
  const selected = room.wallAlignments?.[wall];
  return ['left', 'center', 'right'].includes(selected) ? selected : defaultAlignment(wall);
}

// Run coordinates increase from the back or outside corner toward the opening.
function defaultAlignment(wall) {
  return wall === 'left' || wall === 'leftReturn' ? 'right' : 'left';
}

export function getAlignedStart(room, wall, start, usable, length) {
  const alignment = getWallAlignment(room, wall);
  if (!length || alignment === defaultAlignment(wall)) return start;
  const slack = Math.max(0, usable - length);
  return start + (alignment === 'center' ? slack / 2 : slack);
}

export function getReachInStart(width, assembled, alignment) {
  const slack = Math.max(0, width - assembled);
  if (alignment === 'left') return 0;
  if (alignment === 'right') return slack;
  return slack / 2;
}
