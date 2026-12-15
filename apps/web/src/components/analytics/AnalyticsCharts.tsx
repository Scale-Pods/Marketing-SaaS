"use client";

import { BarChart3, TrendingUp } from "lucide-react";
import { Card } from "@/components/ui/Card";
import { EmptyState } from "@/components/ui/EmptyState";

export interface PlatformMetricPoint {
  platform: string;
  engagement: number;
}

export interface TrendMetricPoint {
  date: string;
  engagement: number;
}

const EMPTY_MSG =
  "No published posts with results yet. Numbers appear here within 12 hours of your first post.";

export function PlatformBarChart({ data }: { data: PlatformMetricPoint[] }) {
  const max = Math.max(1, ...data.map((d) => d.engagement));

  return (
    <Card className="space-y-4 p-5">
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-base font-semibold text-foreground">
          Engagement by platform
        </h2>
        <BarChart3 className="h-4 w-4 text-primary" />
      </div>

      {data.length === 0 ? (
        <EmptyState
          icon={<BarChart3 className="h-5 w-5" />}
          title="No platform data yet"
          hint={EMPTY_MSG}
          className="p-6"
        />
      ) : (
        <div className="space-y-3 pt-2">
          {data.map((d) => {
            const pct = Math.round((d.engagement / max) * 100);
            return (
              <div key={d.platform} className="space-y-1 text-xs">
                <div className="flex items-center justify-between">
                  <span className="font-semibold capitalize text-foreground">
                    {d.platform}
                  </span>
                  <span className="font-mono text-muted-foreground">
                    {d.engagement.toLocaleString("en-US")}
                  </span>
                </div>
                <div className="h-2.5 overflow-hidden rounded-full bg-fill-tertiary">
                  <div
                    className="h-full rounded-full bg-primary transition-all"
                    style={{ width: `${pct}%` }}
                  />
                </div>
              </div>
            );
          })}
        </div>
      )}
    </Card>
  );
}

export function TrendLineChart({ data }: { data: TrendMetricPoint[] }) {
  const max = Math.max(1, ...data.map((d) => d.engagement));
  const width = 480;
  const height = 180;
  const pad = 16;

  const points = data.map((d, idx) => {
    const x =
      data.length === 1
        ? width / 2
        : pad + (idx / (data.length - 1)) * (width - pad * 2);
    const y = height - pad - (d.engagement / max) * (height - pad * 2);
    return { x, y, ...d };
  });

  const polyline = points.map((p) => `${p.x},${p.y}`).join(" ");

  return (
    <Card className="space-y-4 p-5">
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-base font-semibold text-foreground">
          Trend over time
          <span className="ml-2 text-[11px] font-normal text-muted-foreground">by the day each post went out</span>
        </h2>
        <TrendingUp className="h-4 w-4 text-primary" />
      </div>

      {data.length === 0 ? (
        <EmptyState
          icon={<TrendingUp className="h-5 w-5" />}
          title="No trend data yet"
          hint={EMPTY_MSG}
          className="p-6"
        />
      ) : (
        <div className="space-y-2">
          <svg
            viewBox={`0 0 ${width} ${height}`}
            className="h-44 w-full overflow-visible"
            role="img"
            aria-label="Engagement trend over time"
          >
            <polyline
              fill="none"
              stroke="currentColor"
              strokeWidth="2.5"
              strokeLinecap="round"
              strokeLinejoin="round"
              className="text-primary"
              points={polyline}
            />
            {points.map((p) => (
              <circle
                key={p.date}
                cx={p.x}
                cy={p.y}
                r="4"
                className="fill-primary"
              >
                {/* one string: a title with several children breaks hydration */}
                <title>{`${p.date}: ${p.engagement.toLocaleString("en-US")}`}</title>
              </circle>
            ))}
          </svg>
          <div className="flex justify-between text-[11px] text-muted-foreground">
            <span>{data[0]?.date}</span>
            <span>{data[data.length - 1]?.date}</span>
          </div>
        </div>
      )}
    </Card>
  );
}
