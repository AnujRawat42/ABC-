-- Local dev only. On Cloud SQL create this login with `gcloud sql users create tren_app`.
CREATE ROLE tren_app LOGIN PASSWORD 'tren_app' NOSUPERUSER NOBYPASSRLS;
CREATE DATABASE tren_test OWNER tren_owner;
