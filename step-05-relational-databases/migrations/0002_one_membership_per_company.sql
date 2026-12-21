-- A person has one role in a company, so the role check can never find two.
create unique index "member_organizationId_userId_uidx" on "member" ("organizationId", "userId");
