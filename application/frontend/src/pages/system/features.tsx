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
import { BoxesIcon, PackageCheckIcon, TriangleAlertIcon } from 'lucide-react';

export default function Features() {
  return (
    <StandardLayout>
      <div>
        <Button className="absolute top-10" variant="ghost">
          <BoxesIcon className="mr-3 h-6 w-6" />
          <span>Install features</span>
          {/* Wenn nur install features selektiert wurden! */}
        </Button>

        <h2 className="mb-4 text-2xl">Features</h2>

        <Alert variant="default" className="my-12">
          <TriangleAlertIcon className="pr-2" />
          <Button className="float-right mb-8 ml-4">
            <PackageCheckIcon className="mr-2 h-6 w-6" />
            Install Updates
          </Button>
          <AlertTitle>System updates available!</AlertTitle>
          <AlertDescription>
            Your system is not up to date. Please install updates before adding
            new packages.
            <br />
            Ignoring this warning could lead to version incompatiblities and
            might harm your system!
          </AlertDescription>
        </Alert>

        <div className="">
          <Table>
            <TableCaption>
              {0} features selected to be installed, {0} features selected to be
              removed.
            </TableCaption>
            <TableHeader>
              <TableRow>
                <TableHead>Feature</TableHead>
                <TableHead>Description {/* pkgdesc */}</TableHead>

                <TableHead className="w-36">Action</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              <TableRow>
                <TableCell>
                  <Checkbox className="mr-2 align-top" />
                  <span>libvirt-full</span>
                </TableCell>
                <TableCell>
                  Bundle (meta package) for virtual machines.
                </TableCell>
                <TableCell>
                  <Button variant="link">Install</Button>
                </TableCell>
              </TableRow>

              <TableRow>
                <TableCell>
                  <Checkbox className="ml-6 mr-2 align-top" />
                  <span>libvirt</span>
                </TableCell>
                <TableCell>
                  Core package for virutal machine management.
                </TableCell>
                <TableCell>
                  <Button variant="link">Install</Button>
                </TableCell>
              </TableRow>

              <TableRow>
                <TableCell>
                  <Checkbox className="ml-6 mr-2 align-top" />
                  <span>qemu-base</span>
                </TableCell>
                <TableCell>
                  Preferred hypervisor - Required to run the virtual machines.
                </TableCell>
                <TableCell>
                  <Button variant="link">Install</Button>
                </TableCell>
              </TableRow>

              <TableRow>
                <TableCell>
                  <Checkbox className="ml-6 mr-2 align-top" />
                  <span>libosinfo</span>
                </TableCell>
                <TableCell>
                  Allows entering operating system information to your virtual
                  machines.
                </TableCell>
                <TableCell>
                  <Button variant="link">Install</Button>
                </TableCell>
              </TableRow>

              <TableRow>
                <TableCell>
                  <Checkbox className="mr-2 align-top" />
                  <span>curl</span>
                </TableCell>
                <TableCell>
                  Allows downloading files from web ressources.
                </TableCell>
                <TableCell>
                  <Button variant="link">Install</Button>
                </TableCell>
              </TableRow>

              <TableRow>
                <TableCell>
                  <Checkbox className="mr-2 align-top" />
                  <span>openvswitch</span>
                </TableCell>
                <TableCell>Used to manage virtual networks.</TableCell>
                <TableCell>
                  <Button variant="link">Install</Button>
                </TableCell>
              </TableRow>
            </TableBody>
          </Table>
          <Button className="float-right mt-4">Apply Changes</Button>
        </div>
      </div>
    </StandardLayout>
  );
}
