import StandardLayout from '@/components/layout/standard-layout';
import {
  Alert,
  AlertDescription,
  AlertTitle,
} from '@/components/shadcn/ui/alert';
import { Button } from '@/components/shadcn/ui/button';
import { Checkbox } from '@/components/shadcn/ui/checkbox';
import { Skeleton } from '@/components/shadcn/ui/skeleton';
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
import { isScrolledToBottom, scrollToBottom, unprefix } from '@/lib/utils';
import { client } from '@/trpc-client';
import {
  BoxesIcon,
  CheckIcon,
  PackageCheckIcon,
  RefreshCwIcon,
  TriangleAlertIcon,
} from 'lucide-react';
import { Fragment, useState } from 'react';
import { useLocation } from 'react-router-dom';

type Feature = Awaited<ReturnType<typeof client.system.getFeatures.query>>[0];

export default function Features() {
  const { hash } = useLocation();
  const [loadingFeatures, setLoadingFeatures] = useState(true);
  const [updatesAvailable, setUpdatesAvailable] = useState(false);
  const [features, setFeatures] = useState([] as Feature[]);
  const [checked, setChecked] = useState([] as string[]);
  const [liveResponse, setLiveResponse] = useState('');
  const [busy, setBusy] = useState(false);
  useAsyncEffect(async () => {
    const features = await loadFeatures();

    const toCheck = hash
      .substring(1)
      .split(/,/g)
      .map((x) => 'hyparvisor-feature-' + x);
    const checkedFeatues = new Set<string>();
    const addFeature = (featureName: string) => {
      const feature = getFeature(featureName, features);
      if (!feature) return;
      if (checkedFeatues.has(featureName)) return;
      checkedFeatues.add(featureName);
      for (const f of getSubFeatures(feature, features)) addFeature(f);
    };
    toCheck.forEach(addFeature);
    features
      .filter((f) => f.installed)
      .map((f) => f.pkgname)
      .forEach(addFeature);
    setChecked([...checkedFeatues]);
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

        {features.length > 0 || loadingFeatures ? (
          <>
            <h2 className="mb-4 text-2xl">Features</h2>
            <div className="">
              <Table>
                <TableCaption>
                  {loadingFeatures
                    ? 'Loading features, please wait...'
                    : `${
                        getFeatureChanges().add.length
                      } features selected to be installed, ${
                        getFeatureChanges().remove.length
                      } features selected
                  to be removed.`}
                </TableCaption>
                <TableHeader>
                  <TableRow>
                    <TableHead className="w-64">Feature</TableHead>
                    <TableHead>Description {/* pkgdesc */}</TableHead>
                    <TableHead className="w-28">Status</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {loadingFeatures
                    ? Array.from(
                        Array(countFeatureLength(features) || 8).keys()
                      ).map((i) => (
                        <TableRow key={i}>
                          <TableCell className="flex">
                            <Skeleton className="h-5 w-32" />
                          </TableCell>
                          <TableCell>
                            <Skeleton
                              className="h-5"
                              style={{
                                width:
                                  30 + Math.floor(Math.random() * 30) + 'ch',
                              }}
                            />
                          </TableCell>
                          <TableCell></TableCell>
                        </TableRow>
                      ))
                    : features.map((feature) => makeTableRow(feature))}
                </TableBody>
              </Table>

              <Button className="float-left mt-4" onClick={loadFeatures}>
                <RefreshCwIcon className="mr-3" /> <span>Refresh features</span>
              </Button>
              <Button
                className="float-right mt-4"
                variant={
                  getFeatureChanges().remove.length > 0
                    ? 'destructive'
                    : 'default'
                }
                onClick={async () => {
                  setBusy(true);
                  const liveResponseId =
                    await client.system.changeFeatures.mutate(
                      getFeatureChanges()
                    );
                  const interval = setInterval(async () => {
                    const res = await client.system.getLiveResponse.query({
                      id: liveResponseId,
                    });
                    if (res.response) {
                      const atBottom = isScrolledToBottom();
                      setLiveResponse(res.response);
                      if (atBottom) {
                        setTimeout(() => {
                          scrollToBottom('bottom');
                        }, 0);
                      }
                    }
                    if (res.done) {
                      await loadFeatures();
                      clearInterval(interval);
                      setBusy(false);
                    }
                  }, 2000);
                }}
                disabled={busy}
              >
                <CheckIcon className="mr-3" /> <span>Apply Changes</span>
              </Button>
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
        <div className="clear-both"></div>
        {liveResponse && (
          <pre className="my-8 w-full whitespace-break-spaces bg-secondary p-4">
            {liveResponse}
          </pre>
        )}
      </div>
    </StandardLayout>
  );
  function countFeatureLength(currentFeatures: Feature[]) {
    let result = currentFeatures.length;
    for (const currentFeature of currentFeatures) {
      const subfeatures = currentFeature.depends
        .map((x) => features.find((f) => f.pkgname == x)!)
        .filter((x) => x);
      result += countFeatureLength(subfeatures);
    }
    return result;
  }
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
                if (c) {
                  const addFeature = (pkgname: string) => {
                    const feature = getFeature(pkgname);
                    if (!feature) return;
                    const subFeatures = getSubFeatures(feature);
                    set.add(pkgname);
                    subFeatures.forEach(addFeature);
                  };
                  addFeature(feature.pkgname);
                } else {
                  const removeFeature = (pkgname: string) => {
                    const feature = getFeature(pkgname);
                    if (!feature) return;
                    set.delete(feature.pkgname);
                    feature.depends.forEach(removeFeature);
                  };
                  removeFeature(feature.pkgname);
                }
                setChecked([...set]);
              }}
            />
            <span>{unprefix(feature.pkgname, 'hyparvisor-feature-')}</span>
          </TableCell>
          <TableCell>{feature.pkgdesc}</TableCell>
          <TableCell>{feature.installed && 'Installed'}</TableCell>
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
  async function loadFeatures() {
    setLoadingFeatures(true);
    try {
      const updates = await client.system.getUpdates.query();
      setUpdatesAvailable(updates.packages.length > 0);
    } catch {}
    const features = await client.system.getFeatures.query();
    setFeatures(features);
    setChecked(features.filter((f) => f.installed).map((f) => f.pkgname));
    setLoadingFeatures(false);
    return features;
  }
  function getFeatureChanges() {
    const remove = new Set([
      ...features.filter((f) => f.installed).map((f) => f.pkgname),
    ]);
    for (const pkgname of checked) {
      remove.delete(pkgname);
    }

    const add = new Set([
      ...features
        .filter((f) => !f.installed && checked.indexOf(f.pkgname) >= 0)
        .map((f) => f.pkgname),
    ]);

    const removeSubs = (pkgname: string, dst: Set<string>, remove: boolean) => {
      const feature = getFeature(pkgname);
      if (!feature) return;
      if (remove) dst.delete(pkgname);
      feature.depends.forEach((x) => removeSubs(x, dst, true));
    };

    [...add].forEach((x) => removeSubs(x, add, false));
    [...remove].forEach((x) => removeSubs(x, remove, false));

    return { add: [...add], remove: [...remove] };
  }
  function getFeature(pkgname: string, featureSource: Feature[] | null = null) {
    const res = (featureSource ?? features).filter(
      (x) => x.pkgname === pkgname
    );
    if (res.length <= 0) return null;
    return res[0];
  }
  function getSubFeatures(
    feature: Feature,
    featureSource: Feature[] | null = null
  ) {
    return feature.depends.filter((x) =>
      (featureSource ?? features).some((f) => f.pkgname == x)
    );
  }
}
