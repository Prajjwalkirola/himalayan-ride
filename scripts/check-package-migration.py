"""Isolated SQLite smoke tests; does not replace D1/Worker/browser tests."""
import pathlib, sqlite3
root = pathlib.Path(__file__).resolve().parents[1]
db = sqlite3.connect(':memory:')
db.execute('PRAGMA foreign_keys=ON')
for migration in sorted((root / 'apps/api/migrations').glob('*.sql')):
    db.executescript(migration.read_text())
    print(migration.name, 'OK')
assert db.execute('PRAGMA integrity_check').fetchone()[0] == 'ok'
assert not db.execute('PRAGMA foreign_key_check').fetchall()
assert db.execute("SELECT count(*) FROM tour_packages WHERE id LIKE 'catalog-%'").fetchone()[0] == 10
db.execute("UPDATE tour_packages SET published=1,pickup='Bhimtal',hours=8,price_paise=500000 WHERE id='catalog-nainital-bhimtal'")
now=1900000000
start=now+86400
end=start+28800
def make_booking(id):
    db.execute("""INSERT INTO bookings(id,public_reference,customer_name,customer_phone,pickup,destination,trip_type,requested_start,requested_end,passengers,privacy_acknowledged_at,privacy_policy_version,created_at,updated_at)
    VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)""",(id,'HR-TEST-'+id,'Synthetic Test','+919000000000','Bhimtal','Nainital – Bhimtal Sightseeing','CUSTOM_TOUR',start,end,2,now,'test',now,now))
# Test the actual SQL embedded in createBooking.
module=(root/'apps/api/src/domain/bookings.ts').read_text()
snapshot=module.split('INSERT INTO package_booking_details',1)[1].split('`)',1)[0]
snapshot='INSERT INTO package_booking_details'+snapshot
def attach(id, package, notes):
    db.execute(snapshot,(id,package,notes,'Bhimtal','Nainital – Bhimtal Sightseeing',end-start,package,now,now))
db.commit()
with db:
    make_booking('normal');attach('normal','catalog-nainital-bhimtal',None)
    make_booking('custom');attach('custom','catalog-nainital-bhimtal','Add photography and a stop')
assert db.execute("SELECT listed_price_paise,customized FROM package_booking_details WHERE booking_id='normal'").fetchone()==(500000,0)
assert db.execute("SELECT customized FROM package_booking_details WHERE booking_id='custom'").fetchone()==(1,)
with db:
    db.execute("UPDATE tour_packages SET visible_until=? WHERE id='catalog-nainital-bhimtal'",(now-1,))
try:
    with db:
        make_booking('expired');attach('expired','catalog-nainital-bhimtal',None)
    raise AssertionError('Expired package accepted')
except sqlite3.IntegrityError:
    pass
assert not db.execute("SELECT id FROM bookings WHERE id='expired'").fetchall()
assert db.execute("SELECT listed_price_paise FROM package_booking_details WHERE booking_id='normal'").fetchone()==(500000,)
with db:
    db.execute("INSERT INTO photo_requests(id,name,email,phone,service,venue,start,end,notes) VALUES(?,?,?,?,?,?,?,?,?)",('photo-test','Synthetic Test','test@example.invalid','+919000000000','Graduation portraits','Test venue',start,end,'Custom description'))
    assert db.execute("SELECT count(*) FROM photography_outbox WHERE request_id='photo-test'").fetchone()[0]==2
    db.execute("UPDATE photo_requests SET status='CONFIRMED' WHERE id='photo-test'")
    db.execute("UPDATE photo_requests SET status='COMPLETED' WHERE id='photo-test'")
assert db.execute("SELECT count(*) FROM photography_outbox WHERE request_id='photo-test'").fetchone()[0]==4
assert db.execute("SELECT notes FROM photo_requests WHERE id='photo-test'").fetchone()[0]=='Custom description'
print('PASS: migration integrity, draft seeds, standard/custom package snapshot, expired-package rollback, photography outbox events and description')
