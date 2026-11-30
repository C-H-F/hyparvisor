import StandardLayout from '@/components/layout/standard-layout';
import { AboutHost } from '@/components/system/about';
import { Maintenance } from '@/components/system/maintenance';
import { Pill } from '@/components/system/parts';
import { Settings } from '@/components/system/settings';
import { hostStatus, useHostMessages } from '@/lib/host-status';
import { useEffect } from 'react';
import { useLocation } from 'react-router-dom';

// The installation of the host: what needs to be done, and its basic
// settings. The load of the host is on the dashboard.
export default function SystemOverview() {
  const messages = useHostMessages();
  const status = hostStatus(messages);
  // Links like /system#update-server, from the dashboard and the messages.
  const { hash } = useLocation();
  useEffect(() => {
    if (hash) document.getElementById(hash.slice(1))?.scrollIntoView();
  }, [hash]);
  return (
    <StandardLayout>
      <div className="flex max-w-7xl flex-col gap-7">
        <header className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <h1 className="text-2xl font-semibold">System</h1>
            <p className="mt-1.5 text-sm text-muted-foreground">
              The installation of this host: what needs to be done, and its
              basic settings.
            </p>
          </div>
          {status && (
            <Pill
              tone={
                status === 'ok'
                  ? 'ok'
                  : status === 'critical'
                    ? 'critical'
                    : 'attention'
              }
              dot
              title={messages!.map((x) => x.title).join('\n') || undefined}
            >
              {status === 'ok'
                ? 'Everything is fine'
                : messages!.length === 1
                  ? '1 thing to do'
                  : `${messages!.length} things to do`}
            </Pill>
          )}
        </header>
        <div className="flex flex-wrap items-start gap-7">
          <div className="flex min-w-0 flex-[999_1_620px] flex-col gap-7">
            <Maintenance />
            <Settings />
          </div>
          <AboutHost />
        </div>
      </div>
    </StandardLayout>
  );
}
