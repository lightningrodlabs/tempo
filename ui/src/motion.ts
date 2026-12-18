/** Frames that grow a panel of `width`, centered at `center`, out of the rect `from`. */
export function morphFrames(from: DOMRect, center: { x: number; y: number }, width: number): Keyframe[] {
  const dx = from.x + from.width / 2 - center.x;
  const dy = from.y + from.height / 2 - center.y;
  const scale = from.width / width;
  return [
    { opacity: 0, transform: `translate(${dx}px, ${dy}px) scale(${scale})` },
    { opacity: 1, transform: 'none' },
  ];
}
