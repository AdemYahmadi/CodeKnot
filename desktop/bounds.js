function fitBounds({ x, y, width, height }, area) {
  // Keeps the whole window on the display.
  const size = { width: Math.min(width, area.width), height: Math.min(height, area.height) };
  return {
    ...size,
    x: Math.min(Math.max(x, area.x), area.x + area.width - size.width),
    y: Math.min(Math.max(y, area.y), area.y + area.height - size.height),
  };
}

function usualBounds(area) {
  const width = Math.min(Math.round(area.width * 0.85), 1440);
  const isVertical = area.height > area.width;
  const height = Math.min(Math.round(area.height * 0.85), Math.round(width * (isVertical ? 1.25 : 0.64)));
  return {
    x: Math.round(area.x + (area.width - width) / 2),
    y: Math.round(area.y + (area.height - height) / 2),
    width,
    height,
  };
}

module.exports = { fitBounds, usualBounds };
