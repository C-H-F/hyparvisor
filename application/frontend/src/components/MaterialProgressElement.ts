class MaterialProgressElement extends HTMLElement {
  static get observedAttributes() {
    return ['color', 'duration', 'dots', 'label', 'gap-delay'];
  }
  constructor() {
    super();
    this.attachShadow({ mode: 'open' });
  }
  connectedCallback() {
    this.render();
  }
  attributeChangedCallback(_name: string, oldValue: string, newValue: string) {
    if (oldValue !== newValue) this.render();
  }
  render() {
    const label = this.getAttribute('label');
    const dots = +(this.getAttribute('dots') || '5');
    const gapDelay = +(this.getAttribute('gap-delay') || '0.25');
    const color = (this.getAttribute('color') || '#2563eb').split(',');
    const duration = +(this.getAttribute('duration') || '4.5');

    const maxDelay = gapDelay * (dots - 1);
    const availableAnimationTime = duration - maxDelay - 0.1;
    const finPerc = Math.floor((availableAnimationTime / duration) * 100);

    this.shadowRoot!.innerHTML = `
      <style>
        :host {
          display: block;
          position: relative;
          width: 100%;
          height: 100%;
          overflow: hidden;
        }
        .track {
          width: 60%;
          height: 100%;
          min-height: 4px;
          position: relative;
          animation-name: track-shift;
          animation-duration: ${duration}s;
          animation-timing-function: linear;
          animation-iteration-count: infinite;
        }
        .dot {
          position: absolute;
          top: 0;
          height: 100%;
          aspect-ratio: 1/1;
          border-radius: 50%;
          opacity: 0;
          animation-name: material-travel;
          animation-duration: ${duration}s;
          /*animation-timing-function: ease-in-out;*/
          animation-timing-function: cubic-bezier(0.8, 0, 0.2, 1);
          animation-iteration-count: infinite;
        }
        @keyframes material-travel {

          /*
          0% { left: -10%; opacity: 0; }
          5% { opacity: 0; }
          45% { opacity: 1; }
          50% { left: 50%; }
          55% { opacity: 1; }
          95% { opacity: 0; }
          100% { left: 110%; opacity: 0; }
          */

          0% { left: -10%; opacity: 0; }
          ${Math.floor((5 * finPerc) / 100)}% { opacity: 0; }
          ${Math.floor((45 * finPerc) / 100)}% { opacity: 1; }
          ${Math.floor((50 * finPerc) / 100)}% { left: 50%; }
          ${Math.floor((55 * finPerc) / 100)}% { opacity: 1; }
          ${Math.floor((95 * finPerc) / 100)}% { opacity: 0; }
          ${Math.floor((100 * finPerc) / 100)}% { left: 110%; opacity: 0; }
          100% { opacity: 0; }

        }

        @keyframes track-shift {
          0% { left: 0%; }
          100% { left: 40%; }
        }
        @media (prefers-reduced-motion: reduce) {
          .dot {
            display: inline-block;
            margin: 0;
            padding: 0;
            position: static;
            animation: none;
            opacity: 1;
            top: 0;
            transform: none !important;
          }
          .track {
            width: 100%;
            left: 0;
            animation: none;
            display: flex;
            gap: 8px;
            justify-content: center;
            align-items: center;
          }
        }

      </style>
      <div
        class="track"
        role="progressbar"
        aria-label="${label}"
        aria-valuemin="0"
        aria-valuemax="100"
      >
        ${Array.from(Array(dots).keys())
          .map((i) => {
            const delay = i * gapDelay;

            return `
              <div
                class="dot"
                aria-hidden="true"
                style="
                  transform: translateX(-${i * 200}%);
                  animation-delay: ${delay}s;
                  background-color: ${color[i % color.length]};
                "
              ></div>
            `;
          })
          .join('')}
      </div>
    `;
  }
}
if (!customElements.get('material-progress')) {
  customElements.define('material-progress', MaterialProgressElement);
}
export default MaterialProgressElement;
