"use client";

import AllLeadsView from "@/components/SmAgent/AllLeadsView";

// Same lead list as the sales agents see, view-only.
export default function MarketingLeadsPage() {
  return <AllLeadsView basePath="/marketing/leads" readOnly />;
}
