interface PermissionManifest {
  host_permissions?: string[];
  optional_host_permissions?: string[];
}

/** Moves the site origins to optional_host_permissions, or keeps them in host_permissions when `grant` is set. */
export function applySiteOrigins(
  manifest: PermissionManifest,
  origins: readonly string[],
  grant: boolean,
): void {
  const rest = (manifest.host_permissions ?? []).filter(
    (o) => !origins.includes(o),
  );
  const optional = (manifest.optional_host_permissions ?? []).filter(
    (o) => !origins.includes(o),
  );
  if (grant) {
    manifest.host_permissions = [...new Set([...rest, ...origins])];
    if (optional.length) manifest.optional_host_permissions = optional;
    else delete manifest.optional_host_permissions;
  } else {
    manifest.host_permissions = rest;
    manifest.optional_host_permissions = [
      ...new Set([...optional, ...origins]),
    ];
  }
}
