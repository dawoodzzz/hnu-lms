-- The official PostgreSQL image runs this once, on an empty volume.
\getenv app_password HNU_DB_PASSWORD
CREATE ROLE hnu LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE PASSWORD :'app_password';
ALTER DATABASE hnu_dev OWNER TO hnu;
