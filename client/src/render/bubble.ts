// A quick-chat line above a soldier's head: dark pill, coloured edge, white text.
import { BitmapText, Container, Graphics } from 'pixi.js';
import { FONT } from './font';

export class ChatBubble {
  root = new Container();
  private bg = new Graphics();
  private text = new BitmapText({ text: '', style: { fontFamily: FONT, fontSize: 15 } });

  constructor() {
    this.text.anchor.set(0.5, 0.5);
    this.root.addChild(this.bg, this.text);
  }

  set(line: string, color: number): void {
    this.text.text = line;
    const w = this.text.width + 18;
    const h = 24;
    this.bg.clear()
      .roundRect(-w / 2, -h / 2, w, h, 12).fill({ color: 0x070b18, alpha: 0.86 })
      .roundRect(-w / 2, -h / 2, w, h, 12).stroke({ width: 2, color });
  }

  /** Pop in, float, fade: `age` and `left` in seconds. */
  pose(x: number, y: number, age: number, left: number): void {
    const pop = Math.min(1, age * 10);
    this.root.scale.set(0.7 + 0.3 * pop);
    this.root.position.set(Math.round(x), Math.round(y - Math.min(1, age * 4) * 6));
    this.root.alpha = Math.min(1, left / 0.35);
  }

  destroy(): void {
    this.root.destroy({ children: true });
  }
}
