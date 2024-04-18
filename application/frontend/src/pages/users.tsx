import StandardLayout from '@/components/layout/standard-layout';
import { Button } from '@/components/shadcn/ui/button';
import { Card } from '@/components/shadcn/ui/card';
import { CheckIcon, XIcon } from 'lucide-react';

export function Users() {
  return (
    <StandardLayout>
      <div className="flex flex-wrap gap-3">
        <Card className="flex flex-col p-3">
          <h3 className="font-bold">root</h3>
          <p className="my-5 text-xs italic">Administrator</p>
          <div className="flex-grow"></div>
          <div className="flex gap-3">
            <Button>Change Password</Button>
            <Button variant="destructive">Delete Account</Button>
          </div>
        </Card>
        <Card className="p-3">
          <h3>Logins</h3>
          <ul className="my-3 text-sm">
            <li>13.12.2024 08:04:14 (3 days ago)</li>
            <li>13.12.2024 08:04:14 (3 days ago)</li>
            <li>13.12.2024 08:04:14 (3 days ago)</li>
          </ul>
          <a href="#" className="text-blue-500 underline">
            Show more...
          </a>
        </Card>
        <Card className="p-3">
          <h3>Permissions</h3>
          <ul className="my-3 columns-2">
            {/* TODO: Group stuff if all is allowed or forbidden */}
            <li>
              <CheckIcon className="inline-block w-4 text-green-500" /> Create
              User
            </li>
            <li>
              <CheckIcon className="inline-block w-4 text-green-500" /> Delete
              User
            </li>
            <li>
              <CheckIcon className="inline-block w-4 text-green-500" /> Grant
              Permission
            </li>
            <li>
              <CheckIcon className="inline-block w-4 text-green-500" /> Create
              VM
            </li>
            <li>
              <XIcon className="inline-block w-4 text-red-500" /> Delete own
              Account
            </li>
          </ul>
        </Card>
      </div>
    </StandardLayout>
  );
}
