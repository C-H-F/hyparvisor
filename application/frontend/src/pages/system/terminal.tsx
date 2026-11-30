import StandardLayout from '@/components/layout/standard-layout';
import { Terminal as XTerm } from 'xterm';
import { FitAddon } from 'xterm-addon-fit';
import { debounce } from 'debounce';
import { client } from '@/trpc-client';
import { toAbsoluteWebsocketUrl } from '@/lib/utils';
import { useEffect, useRef } from 'react';

// Space kept below the terminal: the padding of <main>.
const BOTTOM_GAP = 20;
const MIN_HEIGHT = 240;

// xterm 5.3 measures characters in a 50000px wide element at the left edge
// of <body>, which lets the whole page scroll sideways. Moved out of the
// page to the left, it measures the same.
function moveMeasureElementAway() {
  for (const x of document.body.children) {
    const style = (x as HTMLElement).style;
    if (style?.top === '-50000px' && style.width === '50000px')
      style.left = '-50000px';
  }
}

// A shell on the host, as large as the window allows.
export default function Terminal() {
  const container = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const element = container.current;
    if (!element) return;
    let closed = false;
    const xTerm = new XTerm();
    const fitAddon = new FitAddon();
    xTerm.loadAddon(fitAddon);
    xTerm.open(element);
    moveMeasureElementAway();

    // From the top of the terminal to the bottom of the window.
    const fit = () => {
      if (closed) return;
      const top = element.getBoundingClientRect().top + window.scrollY;
      element.style.height = `${Math.max(MIN_HEIGHT, window.innerHeight - top - BOTTOM_GAP)}px`;
      fitAddon.fit();
    };
    const fitLater = debounce(fit, 100);
    const resizeObserver = new ResizeObserver(() => fitLater());
    resizeObserver.observe(element);
    window.addEventListener('resize', fitLater);
    fit();

    let dots = 0;
    const connecting = setInterval(() => {
      xTerm.clear();
      xTerm.write('\rConnecting to server' + '.'.repeat(dots));
      dots = (dots + 1) % 4;
    }, 1000);

    let ws: WebSocket | null = null;
    client.system.spawnShell
      .mutate()
      .then((url) => {
        if (closed) return;
        ws = new WebSocket(toAbsoluteWebsocketUrl(url));
        const socket = ws;
        socket.onopen = () => {
          clearInterval(connecting);
          xTerm.clear();
          xTerm.write('\r\x1b[K');
          // The shell starts with the size of the terminal.
          socket.send(
            JSON.stringify({
              type: 'resize',
              cols: xTerm.cols,
              rows: xTerm.rows,
            })
          );
          xTerm.focus();
        };
        socket.onmessage = (evt) => xTerm.write(evt.data);
        socket.onclose = () => {
          clearInterval(connecting);
          if (!closed) xTerm.write('\r\n\r\nThe connection was closed.\r\n');
        };
        xTerm.onData((c) => {
          if (socket.readyState === WebSocket.OPEN)
            socket.send(JSON.stringify({ c }));
        });
        xTerm.onResize(
          debounce(({ cols, rows }: { cols: number; rows: number }) => {
            if (socket.readyState === WebSocket.OPEN)
              socket.send(JSON.stringify({ type: 'resize', cols, rows }));
          }, 300)
        );
      })
      .catch((err) => {
        clearInterval(connecting);
        if (!closed) xTerm.write('\r\nCould not open a shell: ' + err);
      });

    // Leaving the page ends the shell and removes everything xterm added.
    return () => {
      closed = true;
      clearInterval(connecting);
      fitLater.clear();
      resizeObserver.disconnect();
      window.removeEventListener('resize', fitLater);
      ws?.close();
      xTerm.dispose();
    };
  }, []);

  return (
    <StandardLayout>
      <div
        ref={container}
        className="relative w-full min-w-0 overflow-hidden"
        style={{ height: MIN_HEIGHT }}
      />
    </StandardLayout>
  );
}
