import StandardLayout from '@/components/layout/standard-layout';
import {
  Alert,
  AlertDescription,
  AlertTitle,
} from '@/components/shadcn/ui/alert';
import { Button } from '@/components/shadcn/ui/button';
import { Checkbox } from '@/components/shadcn/ui/checkbox';
import {
  Table,
  TableBody,
  TableCaption,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/shadcn/ui/table';
import { useAsyncEffect } from '@/lib/react-utils';
import { unprefix } from '@/lib/utils';
import { client } from '@/trpc-client';
import { BoxesIcon, PackageCheckIcon, TriangleAlertIcon } from 'lucide-react';
import { Fragment, useState } from 'react';

type Feature = Awaited<ReturnType<typeof client.system.getFeatures.query>>[0];

export default function Features() {
  const [loadingFeatures, setLoadingFeatures] = useState(true);
  const [updatesAvailable, setUpdatesAvailable] = useState(false);
  const [features, setFeatures] = useState([] as Feature[]);
  const [checked, setChecked] = useState([] as string[]);
  useAsyncEffect(async () => {
    setLoadingFeatures(true);
    try {
      const updates = await client.system.getUpdates.query();
      setUpdatesAvailable(updates.packages.length > 0);
    } catch {}
    const features = await client.system.getFeatures.query();
    setFeatures(features);
    setChecked(features.filter((f) => f.installed).map((f) => f.pkgname));
    setLoadingFeatures(false);
  }, []);

  return (
    <StandardLayout>
      <div>
        {!updatesAvailable && features.length > 0 && (
          <Button className="absolute top-10" variant="ghost">
            <BoxesIcon className="mr-3 h-6 w-6" />
            <span>Install features</span>
            {/* Wenn nur install features selektiert wurden! */}
          </Button>
        )}

        {updatesAvailable && (
          <Alert variant="default" className="mb-12">
            <TriangleAlertIcon className="pr-2" />
            <a href="/system/update">
              <Button className="float-right mb-8 ml-4">
                <PackageCheckIcon className="mr-2 h-6 w-6" />
                Install Updates
              </Button>
            </a>
            <AlertTitle>System updates available!</AlertTitle>
            <AlertDescription>
              Your system is not up to date! Please install updates before
              adding new packages.
              <br />
              Ignoring this warning could lead to version incompatiblities and
              might harm your system!
            </AlertDescription>
          </Alert>
        )}

        {loadingFeatures ? (
          <div>Loading features...</div>
        ) : features.length > 0 ? (
          <>
            <h2 className="mb-4 text-2xl">Features</h2>
            <div className="">
              <Table>
                <TableCaption>
                  {0} features selected to be installed, {0} features selected
                  to be removed.
                </TableCaption>
                <TableHeader>
                  <TableRow>
                    <TableHead>Feature</TableHead>
                    <TableHead>Description {/* pkgdesc */}</TableHead>

                    <TableHead className="w-36">Action</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {features.map((feature) => makeTableRow(feature))}
                </TableBody>
              </Table>
              <Button className="float-right mt-4">Apply Changes</Button>
            </div>
          </>
        ) : (
          <div className="flex flex-col items-center">
            <BoxesIcon className="h-40 w-40 opacity-25" />
            <p className="text-center text-3xl opacity-25">
              No features found.
            </p>
            <p className="opacity-25">Check your Hyparvisor istallation!</p>
          </div>
        )}
      </div>
    </StandardLayout>
  );

  function makeTableRow(feature: Feature, prefix = '', depth = 0) {
    return (
      <Fragment key={prefix + feature.pkgname}>
        <TableRow>
          <TableCell>
            <Checkbox
              className="mr-2 align-top"
              style={{ marginLeft: `calc(${depth} * 3ch)` }}
              checked={checked.indexOf(feature.pkgname) >= 0}
              onCheckedChange={(c) => {
                const set = new Set(checked);
                if (c) set.add(feature.pkgname);
                else set.delete(feature.pkgname);
                setChecked([...set]);
              }}
            />
            <span>{unprefix(feature.pkgname, 'hyparvisor-feature-')}</span>
          </TableCell>
          <TableCell>{feature.pkgdesc}</TableCell>
        </TableRow>

        {feature.depends
          .filter((x) => x.startsWith('hyparvisor-feature-'))
          .map((f) => features.find((x) => x.pkgname == f))
          .filter((x) => x)
          .map((f) =>
            makeTableRow(f!, prefix + feature.pkgname + '/', depth + 1)
          )}
      </Fragment>
    );
  }
}
