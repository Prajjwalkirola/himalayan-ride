-- Run only after configuring owner token, Turnstile and Gmail. Owner confirmed six passengers.
INSERT INTO vehicles (id,display_name,manufacturer,model,registered_seats,passenger_capacity,capacity_status,status,turnaround_minutes)
VALUES ('himalayan-innova','Toyota Innova Crysta','Toyota','Innova Crysta',7,6,'VERIFIED','ACTIVE',60)
ON CONFLICT(id) DO NOTHING;
INSERT INTO owner_accounts (id,login_identifier,status,external_identity)
VALUES ('himalayan-owner','owner','ACTIVE','configured-owner-bearer') ON CONFLICT(id) DO NOTHING;
UPDATE business_settings SET configuration_ready=1,public_booking_enabled=1,updated_at=unixepoch() WHERE id=1 AND EXISTS (SELECT 1 FROM vehicles WHERE id='himalayan-innova' AND status='ACTIVE' AND capacity_status='VERIFIED' AND passenger_capacity=6) AND EXISTS (SELECT 1 FROM owner_accounts WHERE id='himalayan-owner' AND status='ACTIVE');
