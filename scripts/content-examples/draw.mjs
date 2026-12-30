// Regenerate the checked-in artwork with Node, Chrome and ffmpeg:
// node scripts/content-examples/draw.mjs [chrome-executable]
import { spawnSync } from 'node:child_process';
import { writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';

const colors = [
  ['#252345', '#393467', '#f5cf9c', '#ff744f', '#ad9eff'],
  ['#182f33', '#275455', '#e4ed9e', '#a4d993', '#96e6dd'],
  ['#341d27', '#733143', '#ffe191', '#ff7f60', '#ffb9c8'],
  ['#202a42', '#324f74', '#fdd998', '#f9a86a', '#99d5ff'],
  ['#302136', '#644056', '#e9dbef', '#ee81a9', '#ffba73'],
  ['#26332f', '#3b594d', '#fff0c0', '#efd167', '#86b8a5'],
  ['#252843', '#494171', '#f8e8c8', '#c693ff', '#fb775d'],
  ['#282c32', '#48505c', '#fff0b9', '#faa778', '#b5cad7'],
  ['#123438', '#25616b', '#f9eab1', '#74c9a6', '#f7ac7b'],
  ['#321e43', '#58376c', '#ffddc0', '#f59692', '#b2a9ff'],
  ['#2d301c', '#555734', '#fff8bd', '#d9cc55', '#f3a67b'],
  ['#2b2035', '#563347', '#f6e9cf', '#f28762', '#ce8ea5'],
];

const chrome = process.argv[2] ?? (process.platform === 'darwin'
  ? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome' : '/usr/bin/google-chrome');
const browser = await chromium.launch({ executablePath: chrome });
try {
  const page = await browser.newPage();
  const draw = (index, width, height, frames = 1) => page.evaluate(({ index, width, height, frames, palette }) => {
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    const [base, shade, paper, warm, cool] = palette;
    const W = 600;
    const H = height * W / width;
    ctx.scale(width / W, width / W);
    function line(color, weight) {
      ctx.strokeStyle = color;
      ctx.lineWidth = weight;
      ctx.stroke();
    }
    function circle(x, y, radius, color, outline = false) {
      ctx.beginPath();
      ctx.arc(x, y, radius, 0, Math.PI * 2);
      if (outline) line(color, 2);
      else {
        ctx.fillStyle = color;
        ctx.fill();
      }
    }
    function polygon(points, color) {
      ctx.beginPath();
      ctx.moveTo(...points[0]);
      points.slice(1).forEach((point) => ctx.lineTo(...point));
      ctx.closePath();
      ctx.fillStyle = color;
      ctx.fill();
    }
    function arch(x, y, radius, color, outline = false) {
      ctx.beginPath();
      ctx.moveTo(x - radius, y + radius);
      ctx.arc(x, y, radius, Math.PI, 0);
      ctx.lineTo(x + radius, y + radius);
      if (outline) line(color, 2);
      else {
        ctx.fillStyle = color;
        ctx.fill();
      }
    }
    const out = [];
    for (let frame = 0; frame < frames; frame++) {
      const phase = frame * Math.PI * 2 / frames;
      const motion = Math.sin(phase);
      const sky = ctx.createLinearGradient(0, 0, W, H);
      sky.addColorStop(0, base);
      sky.addColorStop(1, shade);
      ctx.fillStyle = sky;
      ctx.fillRect(0, 0, W, H);
      ctx.strokeStyle = paper + '46';
      ctx.lineWidth = 1;
      ctx.strokeRect(24, 24, W - 48, H - 48);
      for (let y = 44; y < H - 28; y += 20) {
        for (let x = 44; x < W - 28; x += 20) {
          ctx.fillStyle = (x + y) % 60 ? paper + '16' : paper + '36';
          ctx.fillRect(x, y, 2, 2);
        }
      }
      ctx.save();
      ctx.translate(0, H / 2);
      switch (index % 6) {
        case 0: {
          circle(311 + 33 * motion, -69, 102, warm);
          for (let row = 0; row < 4; row++) {
            const y = row * 51 - 7;
            polygon([[67, y + 62], [247, y - 52], [302, y - 22], [406, y - 70], [533, y + 15], [533, y + 29], [409, y - 38], [284, y + 25], [247, y + 7], [170, y + 63]], row % 2 ? cool : paper);
          }
          break;
        }
        case 1: {
          for (let offset = 0; offset < 3; offset++) {
            arch(170 + offset * 130, -36 + offset * 32, 73, [cool, warm, paper][offset]);
            for (let radius = 83; radius <= 111; radius += 14) arch(170 + offset * 130, -36 + offset * 32, radius, paper + '6a', true);
          }
          circle(430 + 26 * motion, -109, 23, warm);
          break;
        }
        case 2: {
          ctx.save();
          ctx.translate(300, 0);
          ctx.rotate(phase / 2 - 0.28);
          for (let petal = 0; petal < 8; petal++) {
            ctx.rotate(Math.PI / 4);
            circle(102, 0, 60, [paper, warm, cool, paper][petal % 4] + 'da');
            circle(119, 0, 75, paper + '6b', true);
          }
          circle(0, 0, 48, base);
          circle(0, 0, 33, paper);
          ctx.restore();
          break;
        }
        case 3: {
          for (let ring = 0; ring < 9; ring++) {
            ctx.save();
            ctx.translate(300, 0);
            ctx.rotate(ring * 0.1 + 0.22 * motion);
            ctx.beginPath();
            ctx.ellipse(0, 0, 234 - ring * 13, 38 + ring * 5, 0, 0, Math.PI * 2);
            line(ring % 2 ? cool : paper, ring === 0 ? 3 : 2);
            ctx.restore();
          }
          circle(300 + 38 * motion, 0, 73, warm);
          circle(317 + 38 * motion, -14, 58, paper);
          circle(118, -92, 11, cool);
          circle(514, 81, 9, warm);
          break;
        }
        case 4: {
          for (let step = 0; step < 9; step++) {
            const x = 112 + step * 47;
            const y = 115 - step * (20 + motion * 2);
            polygon([[x, y], [x + 26, y - 38], [x + 54, y], [x + 26, y + 39]], [warm, cool, paper][step % 3]);
            polygon([[x + 26, y + 39], [x + 54, y], [x + 54, y + 18], [x + 26, y + 57]], [warm, cool, paper][step % 3] + '61');
          }
          circle(165, -98, 41, paper);
          circle(182, -112, 32, base);
          break;
        }
        case 5: {
          for (let tile = 0; tile < 12; tile++) {
            const x = 150 + tile % 4 * 100;
            const y = -104 + Math.floor(tile / 4) * 102;
            ctx.save();
            ctx.translate(x, y);
            ctx.rotate((tile % 4) * (Math.PI / 2) + 0.2 * motion);
            ctx.beginPath();
            ctx.arc(0, 0, 49, Math.PI, 0);
            ctx.fillStyle = [warm, cool, paper][tile % 3];
            ctx.fill();
            ctx.beginPath();
            ctx.arc(0, 0, 49, 0, Math.PI);
            line(paper + '95', 2);
            circle(0, 20, 8, paper);
            ctx.restore();
          }
          break;
        }
      }
      for (const [x, y] of [[64, -128], [530, 130]]) {
        ctx.beginPath();
        ctx.moveTo(x - 8, y);
        ctx.lineTo(x + 8, y);
        ctx.moveTo(x, y - 8);
        ctx.lineTo(x, y + 8);
        line(paper, 2);
      }
      ctx.restore();
      const type = frames === 1 ? 'image/jpeg' : 'image/png';
      out.push(canvas.toDataURL(type, 0.89).split(',')[1]);
    }
    return out;
  }, { index, width, height, frames, palette: colors[index] });

  for (let index = 0; index < colors.length; index++) {
    const [jpeg] = await draw(index, 480, 600);
    await writeFile(new URL('shape-' + (index + 1) + '.jpg', import.meta.url), Buffer.from(jpeg, 'base64'));
  }
  for (const [name, index, width, height] of [
    ['orbit', 3, 640, 360], ['petals', 8, 360, 640], ['arches', 1, 360, 640], ['tiles', 11, 640, 360],
  ]) {
    const [cover] = await draw(index, width, height);
    await writeFile(new URL(name + '.jpg', import.meta.url), Buffer.from(cover, 'base64'));
    if (height > width) {
      const [thumbnail] = await draw(index, 640, 360);
      await writeFile(new URL(name + '-wide.jpg', import.meta.url), Buffer.from(thumbnail, 'base64'));
    }
    const frames = await draw(index, width, height, 96);
    const input = Buffer.concat(frames.map((frame) => Buffer.from(frame, 'base64')));
    const result = spawnSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y',
      '-f', 'image2pipe', '-framerate', '24', '-c:v', 'png', '-i', 'pipe:0',
      '-an', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-movflags', '+faststart',
      fileURLToPath(new URL(name + '.mp4', import.meta.url))], { input, stdio: ['pipe', 'inherit', 'inherit'] });
    if (result.status !== 0) throw result.error ?? new Error('ffmpeg could not encode the example video.');
  }
} finally {
  await browser.close();
}
