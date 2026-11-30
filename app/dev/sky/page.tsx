import { notFound } from "next/navigation";
import { Suspense } from "react";
import SkyLab from "./SkyLab";

// Dev-only preview of the rank sky (app/lib/rankBackground.ts) behind mock
// Pulse screens: /dev/sky?rank=oracle&view=live&calm=on. 404 outside `next dev`.
export default function Page() {
  if (process.env.NODE_ENV !== "development") notFound();
  return (
    <Suspense>
      <SkyLab />
    </Suspense>
  );
}
