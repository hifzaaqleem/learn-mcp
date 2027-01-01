-- Single sign-on: one row for each company identity provider. Copied from the output of
-- "npm run auth:generate" after the sso plugin was added. Only adds a table.
create table "ssoProvider" ("id" text not null primary key, "issuer" text not null, "oidcConfig" text, "samlConfig" text, "userId" text not null references "user" ("id") on delete cascade, "providerId" text not null unique, "organizationId" text, "domain" text not null, "domainVerified" integer);
