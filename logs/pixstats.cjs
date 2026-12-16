const fs = require('fs');
const { PNG } = require('pngjs');
function stats(file, boxes) {
  const png = PNG.sync.read(fs.readFileSync(file));
  console.log(file, png.width + 'x' + png.height);
  for (const [x0,y0,x1,y1,name] of boxes) {
    let n = 0, sum = 0, over = [0,0,0,0], max = 0;
    for (let y=y0;y<y1;y++) for (let x=x0;x<x1;x++) {
      const i = (png.width*y + x) << 2;
      const v = Math.max(png.data[i], png.data[i+1], png.data[i+2]);
      sum += v; if (v > 0) n++;
      if (v > 8) over[0]++;
      if (v > 20) over[1]++;
      if (v > 40) over[2]++;
      if (v > 80) over[3]++;
      if (v > max) max = v;
    }
    const total = (x1-x0)*(y1-y0);
    console.log(name, 'avg', (sum/total).toFixed(2), 'max', max,
      '>8', (100*over[0]/total).toFixed(2)+'%', '>20', (100*over[1]/total).toFixed(2)+'%',
      '>40', (100*over[2]/total).toFixed(2)+'%', '>80', (100*over[3]/total).toFixed(2)+'%');
  }
}
stats('logs/v3-closeup.png', [[900,180,1300,560,'right sky'], [60,600,300,760,'bottom-left sky'], [600,150,760,280,'upper left of star']]);
stats('logs/v2-closeup.png', [[900,180,1300,560,'right sky'], [60,600,300,760,'bottom-left sky']]);
