"use client";

import { RotateCcw } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { resetDb } from "@/lib/mock/db";

export function ResetDemoCard() {
  const onReset = () => {
    if (!window.confirm("Reset all demo data to the initial state?")) return;
    resetDb();
    window.location.reload();
  };

  return (
    <Card className="rounded-[32px] border border-border/40 bg-muted/10">
      <CardHeader>
        <CardTitle>Demo data</CardTitle>
      </CardHeader>
      <CardContent className="flex items-center justify-between gap-3">
        <div>
          <div className="font-medium">Reset demo</div>
          <div className="text-sm text-muted-foreground">
            All changes are stored only in this browser. Restore the original
            sample data at any time.
          </div>
        </div>
        <Button variant="outline" onClick={onReset}>
          <RotateCcw className="mr-2 h-4 w-4" />
          Reset
        </Button>
      </CardContent>
    </Card>
  );
}
