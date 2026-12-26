"use client";

import { useEffect, useSyncExternalStore } from "react";
import { usePathname } from "next/navigation";
import { languageTag, type Locale } from "@/lib/i18n";
import { getMessages } from "@/lib/messages";
import { regionName } from "@/lib/traffic-regions";
import { getServerTrafficStats, getTrafficStats, subscribeTrafficStats, trackPageView } from "@/lib/traffic-stats";
import { Icon } from "./icon";

export function TrafficTracker({ enabled }: { enabled: boolean }) {
  const pathname = usePathname();

  useEffect(() => {
    trackPageView(pathname, enabled);
  }, [pathname, enabled]);

  return null;
}

export function TrafficStats({ locale }: { locale: Locale }) {
  const t = getMessages(locale);
  const stats = useSyncExternalStore(subscribeTrafficStats, getTrafficStats, getServerTrafficStats);
  const formatter = new Intl.NumberFormat(languageTag(locale), { notation: "compact", maximumFractionDigits: 1 });
  const countryNames = typeof Intl.DisplayNames === "function"
    ? new Intl.DisplayNames(languageTag(locale), { type: "region" })
    : null;
  const metrics = [
    { label: t.totalPageViews, description: t.pageViewsDescription, value: stats?.pageViews },
    { label: t.totalVisitors, description: t.visitorsDescription, value: stats?.visitors },
  ];

  return (
    <section className="traffic-stats" aria-labelledby="traffic-stats-title">
      <h2 id="traffic-stats-title" className="side-heading">{t.trafficStats}</h2>
      <div className="traffic-panel">
        <dl className="stats-panel traffic-stats-panel">
          {metrics.map(({ label, description, value }) => (
            <div key={label}>
              <dt title={description}>{label}</dt>
              <dd title={value?.toLocaleString(languageTag(locale))}>
                {value === undefined ? "—" : formatter.format(value)}
              </dd>
            </div>
          ))}
        </dl>
        <div className="traffic-countries">
          <div className="traffic-country-heading">
            <h3 title={t.topCountriesDescription}>{t.topCountries}</h3>
            <span title={t.pageViewsDescription}>PV</span>
          </div>
          {stats?.topCountries === undefined ? (
            <p className="traffic-country-empty">—</p>
          ) : stats.topCountries.length === 0 ? (
            <p className="traffic-country-empty">{t.noCountryData}</p>
          ) : (
            <ol className="traffic-country-list" role="list">
              {stats.topCountries.map(({ countryCode, pageViews, topRegions }, index) => (
                <li key={countryCode}>
                  <details>
                    <summary>
                      <span className="traffic-country-rank" aria-hidden="true">{index + 1}</span>
                      <span className="traffic-country-name">
                        {countryNames?.of(countryCode) ?? countryCode}
                        <Icon name="chevron" width="1em" height="1em" />
                      </span>
                      <span className="traffic-country-views" title={pageViews.toLocaleString(languageTag(locale))}>
                        {formatter.format(pageViews)}
                      </span>
                    </summary>
                    <div className="traffic-regions">
                      {topRegions?.length ? (
                        <>
                          <h4>{t.topRegions}</h4>
                          <ol role="list">
                            {topRegions.map(({ regionCode, pageViews: views }) => (
                              <li key={regionCode}>
                                <span>{regionName(countryCode, regionCode, locale)}</span>
                                <span className="traffic-country-views" title={views.toLocaleString(languageTag(locale))}>
                                  {formatter.format(views)}
                                </span>
                              </li>
                            ))}
                          </ol>
                          <small className="traffic-region-credit">
                            {t.regionCredit} · <a href="https://db-ip.com/" referrerPolicy="no-referrer">DB-IP</a>
                          </small>
                        </>
                      ) : <p>{t.noRegionData}</p>}
                    </div>
                  </details>
                </li>
              ))}
            </ol>
          )}
        </div>
      </div>
    </section>
  );
}
