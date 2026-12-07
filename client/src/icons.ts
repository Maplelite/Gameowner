import type { ItemDef } from '../../shared/items';

const TAU = Math.PI * 2;

/**
 * Draws an item icon at the canvas's native size. Icons are generated shapes, so
 * the game ships without any image files.
 */
export function drawItemIcon(canvas: HTMLCanvasElement, item: ItemDef): void {
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  const size = canvas.width;
  ctx.clearRect(0, 0, size, size);
  ctx.save();
  ctx.scale(size / 28, size / 28);
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';

  const { shape, color, accent } = item.icon;

  switch (shape) {
    case 'sword':
    case 'dagger': {
      const long = shape === 'sword';
      ctx.save();
      ctx.translate(14, 14);
      ctx.rotate(-0.7);
      ctx.fillStyle = color;
      ctx.fillRect(-2, long ? -9 : -6, 4, long ? 17 : 13);
      ctx.beginPath();
      ctx.moveTo(-2, long ? -9 : -6);
      ctx.lineTo(0, long ? -12 : -9);
      ctx.lineTo(2, long ? -9 : -6);
      ctx.closePath();
      ctx.fill();
      ctx.fillStyle = accent;
      ctx.fillRect(-6, long ? 8 : 7, 12, 2.5);
      ctx.fillRect(-1.5, long ? 10.5 : 9.5, 3, 4.5);
      ctx.restore();
      break;
    }
    case 'wand': {
      ctx.save();
      ctx.translate(14, 14);
      ctx.rotate(-0.55);
      ctx.fillStyle = accent;
      ctx.fillRect(-1.5, -5, 3, 17);
      ctx.shadowColor = color;
      ctx.shadowBlur = 7;
      ctx.fillStyle = color;
      ctx.beginPath();
      ctx.arc(0, -8, 5, 0, TAU);
      ctx.fill();
      ctx.restore();
      break;
    }
    case 'bow': {
      const a1 = -1.2;
      const a2 = 1.2;
      ctx.strokeStyle = color;
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.arc(17, 14, 10, a1, a2);
      ctx.stroke();
      ctx.strokeStyle = accent;
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.moveTo(17 + Math.cos(a1) * 10, 14 + Math.sin(a1) * 10);
      ctx.lineTo(17 + Math.cos(a2) * 10, 14 + Math.sin(a2) * 10);
      ctx.stroke();
      ctx.strokeStyle = color;
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.moveTo(4, 14);
      ctx.lineTo(23, 14);
      ctx.stroke();
      break;
    }
    case 'knuckle': {
      ctx.fillStyle = accent;
      ctx.beginPath();
      ctx.roundRect(6, 9, 16, 12, 4);
      ctx.fill();
      ctx.fillStyle = color;
      for (let i = 0; i < 3; i++) {
        ctx.beginPath();
        ctx.arc(9.5 + i * 4.5, 15, 2.4, 0, TAU);
        ctx.fill();
      }
      break;
    }
    case 'shell': {
      ctx.fillStyle = color;
      ctx.beginPath();
      ctx.arc(14, 15, 8, 0, TAU);
      ctx.fill();
      ctx.strokeStyle = accent;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(14, 15, 5, 0, TAU * 0.9);
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(14, 15, 2.4, 0, TAU * 0.85);
      ctx.stroke();
      break;
    }
    case 'cap': {
      ctx.fillStyle = color;
      ctx.beginPath();
      ctx.moveTo(5, 17);
      ctx.arc(14, 17, 9, Math.PI, 0);
      ctx.closePath();
      ctx.fill();
      ctx.fillStyle = accent;
      ctx.fillRect(12, 17, 4, 7);
      break;
    }
    case 'leaf': {
      ctx.save();
      ctx.translate(14, 14);
      ctx.rotate(-0.6);
      ctx.fillStyle = color;
      ctx.beginPath();
      ctx.ellipse(0, 0, 5.5, 10, 0, 0, TAU);
      ctx.fill();
      ctx.strokeStyle = accent;
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.moveTo(0, -9);
      ctx.lineTo(0, 9);
      ctx.stroke();
      ctx.restore();
      break;
    }
    default:
      break;
  }

  ctx.restore();
}
