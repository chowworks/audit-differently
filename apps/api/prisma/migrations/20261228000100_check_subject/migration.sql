-- What a check was about when it was raised (#116): for a cost rule check, the expense's kind of spending. A decision
-- (Keep it, Fix it) stays through later checks of the month only while the expense is still that kind; a check
-- decided before this column existed has none, and stays as it was. Add-only.
ALTER TABLE "Check" ADD COLUMN "subject" TEXT;
