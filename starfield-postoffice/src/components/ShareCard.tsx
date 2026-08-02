import { useRef, useCallback, useState } from 'react';
import type { StarData } from '../utils/parseHYG';
import s from './ShareCard.module.css';

/** 情绪类型 → 中文标签 */
const EMOTION_LABELS: Record<string, string> = {
  longing: '思念', regret: '遗憾', relief: '释然',
  anxiety: '焦虑', loneliness: '孤独', hope: '希望',
};

/** 情绪类型 → 中文描述 */
const EMOTION_DESC: Record<string, string> = {
  longing: '把思念寄给星辰',
  regret: '遗憾化作星光',
  relief: '释然如晨星',
  anxiety: '不安托付宇宙',
  loneliness: '孤独也有回应',
  hope: '希望照亮远方',
};

interface ShareCardProps {
  text: string;
  emotionType: string;
  emotionIntensity: number;
  emotionWeight: number;
  star: StarData;
  starId: number;
  isOpen: boolean;
  onClose: () => void;
}

export const ShareCard = ({
  text, emotionType, emotionIntensity, emotionWeight,
  star, starId, isOpen, onClose,
}: ShareCardProps) => {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [copied, setCopied] = useState(false);
  const [previewUrl, setPreviewUrl] = useState('');

  /** 绘制卡片到 Canvas */
  const drawCard = useCallback(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    const W = 600;
    const H = 800;
    canvas.width = W;
    canvas.height = H;
    const ctx = canvas.getContext('2d')!;

    // 1. 星空背景
    const bgGrad = ctx.createRadialGradient(W / 2, H / 2, 0, W / 2, H / 2, H * 0.8);
    bgGrad.addColorStop(0, '#0d0d2b');
    bgGrad.addColorStop(1, '#010108');
    ctx.fillStyle = bgGrad;
    ctx.fillRect(0, 0, W, H);

    // 2. 随机星星
    for (let i = 0; i < 200; i++) {
      const sx = Math.random() * W;
      const sy = Math.random() * H;
      const sr = Math.random() * 1.5 + 0.3;
      const sa = Math.random() * 0.6 + 0.2;
      ctx.beginPath();
      ctx.arc(sx, sy, sr, 0, Math.PI * 2);
      ctx.fillStyle = `rgba(255,255,255,${sa})`;
      ctx.fill();
    }

    // 3. 主星光晕
    const [r, g, b] = star.color;
    const glowGrad = ctx.createRadialGradient(W / 2, 160, 0, W / 2, 160, 200);
    glowGrad.addColorStop(0, `rgba(${Math.round(r * 255)}, ${Math.round(g * 255)}, ${Math.round(b * 255)}, 0.7)`);
    glowGrad.addColorStop(0.3, `rgba(${Math.round(r * 255)}, ${Math.round(g * 255)}, ${Math.round(b * 255)}, 0.2)`);
    glowGrad.addColorStop(1, 'transparent');
    ctx.fillStyle = glowGrad;
    ctx.fillRect(0, 0, W, H);

    // 4. 主星圆点
    ctx.beginPath();
    ctx.arc(W / 2, 160, 16, 0, Math.PI * 2);
    const starGrad = ctx.createRadialGradient(W / 2, 160, 0, W / 2, 160, 16);
    starGrad.addColorStop(0, '#ffffff');
    starGrad.addColorStop(0.3, `rgb(${Math.round(r * 255)}, ${Math.round(g * 255)}, ${Math.round(b * 255)})`);
    starGrad.addColorStop(1, `rgba(${Math.round(r * 255)}, ${Math.round(g * 255)}, ${Math.round(b * 255)}, 0)`);
    ctx.fillStyle = starGrad;
    ctx.fill();

    // 5. 标题
    ctx.fillStyle = '#ffffff';
    ctx.font = 'bold 36px "PingFang SC", "Microsoft YaHei", sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('星穹邮局', W / 2, 280);

    // 6. 情绪标签
    const label = EMOTION_LABELS[emotionType] || emotionType;
    ctx.font = 'bold 20px "PingFang SC", "Microsoft YaHei", sans-serif';
    const labelWidth = ctx.measureText(label).width + 40;
    const labelX = W / 2 - labelWidth / 2;
    const labelY = 310;

    ctx.fillStyle = `rgba(${Math.round(r * 255)}, ${Math.round(g * 255)}, ${Math.round(b * 255)}, 0.2)`;
    ctx.beginPath();
    ctx.roundRect(labelX, labelY - 14, labelWidth, 32, 16);
    ctx.fill();

    ctx.fillStyle = `rgb(${Math.round(r * 255)}, ${Math.round(g * 255)}, ${Math.round(b * 255)})`;
    ctx.fillText(label, W / 2, labelY + 10);

    // 7. 情绪描述
    const desc = EMOTION_DESC[emotionType] || '';
    if (desc) {
      ctx.fillStyle = '#8888aa';
      ctx.font = '16px "PingFang SC", "Microsoft YaHei", sans-serif';
      ctx.fillText(desc, W / 2, 362);
    }

    // 8. 文字内容（多行换行）
    ctx.fillStyle = '#ccccdd';
    ctx.font = '18px "PingFang SC", "Microsoft YaHei", sans-serif';
    const maxWidth = 440;
    const lineHeight = 28;
    let y = 410;
    const lines = wrapText(ctx, text, maxWidth, 4);
    for (const line of lines) {
      ctx.fillText(line, W / 2, y);
      y += lineHeight;
    }

    // 9. 分隔线
    y += 10;
    ctx.strokeStyle = 'rgba(255,255,255,0.1)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(80, y);
    ctx.lineTo(W - 80, y);
    ctx.stroke();

    // 10. 天文数据
    y += 40;
    const dataItems = [
      ['HYG 编号', `#${starId}`],
      ['距离', `${(star.distance * 3.262).toFixed(1)} 光年`],
      ['视星等', star.magnitude.toFixed(2)],
      ['光谱型', star.spectrum || '—'],
      ['赤经', `${star.ra.toFixed(1)}°`],
      ['赤纬', `${star.dec.toFixed(1)}°`],
      ['情绪强度', `${emotionIntensity}/10`],
      ['情绪重量', `${emotionWeight}/10`],
    ];

    const colW = 230;
    const rowH = 26;
    const startX = W / 2 - colW;
    const startY = y;

    ctx.textAlign = 'left';
    dataItems.forEach((item, i) => {
      const col = Math.floor(i / 4);
      const row = i % 4;
      const ix = startX + col * colW;
      const iy = startY + row * rowH;

      ctx.fillStyle = '#6666aa';
      ctx.font = '13px "PingFang SC", "Microsoft YaHei", sans-serif';
      ctx.fillText(item[0], ix, iy);

      ctx.fillStyle = '#ccccdd';
      ctx.font = 'bold 14px "PingFang SC", "Microsoft YaHei", sans-serif';
      ctx.fillText(item[1], ix + 60, iy);
    });

    // 11. 底部
    const footerY = H - 40;
    ctx.fillStyle = '#555577';
    ctx.font = '13px "PingFang SC", "Microsoft YaHei", sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('gxniuma.cn · 把情绪寄给真实星空', W / 2, footerY);

    // 生成预览
    setPreviewUrl(canvas.toDataURL('image/png'));
  }, [star, starId, text, emotionType, emotionIntensity, emotionWeight]);

  /** 下载图片 */
  const handleDownload = useCallback(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    drawCard();
    const link = document.createElement('a');
    link.download = `星穹邮局_HYG-${starId}.png`;
    link.href = canvas.toDataURL('image/png');
    link.click();
  }, [starId, drawCard]);

  /** 复制分享链接 */
  const handleCopyLink = useCallback(async () => {
    try {
      await navigator.clipboard.writeText(
        `我在星穹邮局将心事寄给了 HYG-${starId} 号恒星，来看看你的专属星辰 👉 https://gxniuma.cn`,
      );
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // 降级
    }
  }, [starId]);

  if (!isOpen) return null;

  return (
    <div className={s.overlay} onClick={onClose}>
      <div className={s.modal} onClick={(e) => e.stopPropagation()}>
        <h3 className={s.title}>分享你的星辰</h3>

        {/* 预览区域 */}
        <div className={s.preview}>
          <canvas ref={canvasRef} className={s.canvas} />
          {previewUrl && (
            <img src={previewUrl} alt="分享卡片预览" className={s.previewImg} />
          )}
        </div>

        {/* 按钮 */}
        <div className={s.actions}>
          <button className={s.btnPrimary} onClick={handleDownload}>
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
              <path d="M21 15v4a2 2 0 01-2 2H5a2 2 0 01-2-2v-4M7 10l5 5 5-5M12 15V3" />
            </svg>
            保存图片
          </button>

          <button className={s.btnSecondary} onClick={handleCopyLink}>
            {copied ? (
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                <polyline points="20 6 9 17 4 12" />
              </svg>
            ) : (
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                <rect x="9" y="9" width="13" height="13" rx="2" ry="2" />
                <path d="M5 15H4a2 2 0 01-2-2V4a2 2 0 012-2h9a2 2 0 012 2v1" />
              </svg>
            )}
            {copied ? '已复制' : '复制链接'}
          </button>
        </div>

        <button className={s.btnClose} onClick={onClose}>
          返回星空
        </button>
      </div>
    </div>
  );
};

/** 文本换行工具 */
function wrapText(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number,
  maxLines: number,
): string[] {
  const lines: string[] = [];
  let current = '';
  for (const char of text) {
    const test = current + char;
    const w = ctx.measureText(test).width;
    if (w > maxWidth && current) {
      lines.push(current);
      if (lines.length >= maxLines) {
        if (lines.length === maxLines) lines[lines.length - 1] += '…';
        return lines;
      }
      current = char;
    } else {
      current = test;
    }
  }
  if (current) lines.push(current);
  return lines;
}