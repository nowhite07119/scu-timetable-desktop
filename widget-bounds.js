"use strict";

function validBounds(bounds) {
  return !!bounds && [bounds.x, bounds.y, bounds.width, bounds.height].every(Number.isSafeInteger) &&
    bounds.width > 0 && bounds.height > 0;
}

function minimumWidgetSize(area) {
  return { width: Math.min(area.width, 360), height: Math.min(area.height, 400) };
}

function fitWidgetBounds(area, saved) {
  const min = minimumWidgetSize(area);
  const clamp = (value, low, high) => Math.max(low, Math.min(high, value));
  const bounds = validBounds(saved) ? saved : {
    width: 420, height: Math.min(680, area.height - 48),
    x: area.x + area.width - 444, y: area.y + 24,
  };
  const width = clamp(bounds.width, min.width, area.width);
  const height = clamp(bounds.height, min.height, area.height);
  return {
    x: clamp(bounds.x, area.x, area.x + area.width - width),
    y: clamp(bounds.y, area.y, area.y + area.height - height), width, height,
  };
}

module.exports = { validBounds, minimumWidgetSize, fitWidgetBounds };
