#!/usr/bin/env python3
"""Explicit one-container operation using Docker's local API; never deletes volumes."""
import argparse
import copy
import datetime
import fcntl
import http.client
import json
import os
from pathlib import Path
import socket
import subprocess
import time
import urllib.parse

TARGETS = {
    'cogentia-staging-postgres-1': ('cogentia-staging_postgres-data', 'cogentia-staging-backend-1', 'https://127.0.0.1/cogentia/health'),
    'stoka-postgres-1': ('stoka_db-data', 'stoka-app-1', 'http://127.0.0.1:3000/api/health'),
    'richer-postgres-1': ('richer-postgres-data', 'richer-app-1', 'http://127.0.0.1:8795/api/health'),
}
LOGGING = {'Type': 'json-file', 'Config': {'max-size': '10m', 'max-file': '3'}}


class Docker(http.client.HTTPConnection):
    def __init__(self):
        super().__init__('localhost', timeout=120)

    def connect(self):
        self.sock = socket.socket(socket.AF_UNIX, socket.SOCK_STREAM)
        self.sock.connect('/var/run/docker.sock')


def api(method, path, body=None):
    connection = Docker()
    connection.request(method, path, body=None if body is None else json.dumps(body), headers={'Content-Type': 'application/json'})
    response = connection.getresponse()
    payload = response.read()
    connection.close()
    if response.status >= 400:
        # Docker errors can embed configuration; don't print their payload.
        raise RuntimeError('Docker API failed: ' + method + ' ' + path.split('?')[0] + ' status=' + str(response.status))
    return json.loads(payload) if payload else None


def inspect(name):
    return api('GET', '/containers/' + urllib.parse.quote(name, safe='') + '/json')


def create_body(old, name):
    expected_volume = TARGETS[name][0]
    mounts = old['Mounts']
    if len(mounts) != 1 or mounts[0]['Type'] != 'volume' or mounts[0]['Name'] != expected_volume or mounts[0]['Destination'] != '/var/lib/postgresql/data':
        raise ValueError('unexpected volume mapping')
    expected_ports = {'5432/tcp': [{'HostIp': '127.0.0.1', 'HostPort': '5432'}]} if name == 'cogentia-staging-postgres-1' else {}
    if old['HostConfig'].get('AutoRemove') or (old['HostConfig'].get('PortBindings') or {}) != expected_ports:
        raise ValueError('unexpected lifecycle or published port')
    networks = old['NetworkSettings']['Networks']
    if len(networks) != 1:
        raise ValueError('expected exactly one existing network')
    body = copy.deepcopy(old['Config'])
    body['Image'] = old['Image']  # Immutable local image ID, never a tag update.
    body['HostConfig'] = copy.deepcopy(old['HostConfig'])
    body['HostConfig']['LogConfig'] = copy.deepcopy(LOGGING)
    body['NetworkingConfig'] = {'EndpointsConfig': {key: {'Aliases': [name, 'postgres']} for key in networks}}
    return body


def wait_healthy(name, seconds=120):
    for _ in range(seconds // 2):
        state = inspect(name)['State']
        if state.get('Health', {}).get('Status') == 'healthy':
            return
        if not state.get('Running'):
            raise RuntimeError(name + ' is not running')
        time.sleep(2)
    raise RuntimeError(name + ' health timeout')


def verify(name, old):
    wait_healthy(name)
    current = inspect(name)
    if current['Image'] != old['Image'] or current['Mounts'][0]['Name'] != TARGETS[name][0]:
        raise RuntimeError('image/volume identity changed')
    env = dict(value.split('=', 1) for value in old['Config']['Env'] if '=' in value)
    result = subprocess.run(['docker', 'exec', name, 'psql', '-X', '-U', env['POSTGRES_USER'], '-d', env['POSTGRES_DB'], '-Atc', 'SELECT 1'], capture_output=True, timeout=20)
    if result.returncode or result.stdout.strip() != b'1':
        raise RuntimeError('database read probe failed')
    wait_healthy(TARGETS[name][1])
    response = subprocess.run(['curl', '--insecure', '--silent', '--output', '/dev/null', '--write-out', '%{http_code}', '--max-time', '15', TARGETS[name][2]], capture_output=True)
    if response.returncode or response.stdout != b'200':
        raise RuntimeError('dependent application HTTP health failed')
    return current


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('target', choices=TARGETS)
    parser.add_argument('--apply', action='store_true', required=True)
    args = parser.parse_args()
    if os.geteuid() != 0:
        raise SystemExit('root required')
    os.umask(0o077)
    with open('/run/lock/shared-project-backup.lock', 'w') as lock:
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        name = args.target
        old = inspect(name)
        body = create_body(old, name)
        verify(name, old)
        stamp = datetime.datetime.now(datetime.timezone.utc).strftime('%Y%m%dT%H%M%SZ')
        directory = Path('/var/lib/shared-maintenance') / ('logging-' + name + '-' + stamp)
        directory.mkdir(mode=0o700)
        (directory / 'original-private.json').write_text(json.dumps(old))
        rollback_name = name + '-logging-rollback-' + stamp
        new_id = None
        stopped = False
        renamed = False
        disconnected = []
        started_at = time.time()
        try:
            api('POST', '/containers/' + old['Id'] + '/stop?t=30')
            stopped = True
            api('POST', '/containers/' + old['Id'] + '/rename?name=' + rollback_name)
            renamed = True
            for network in old['NetworkSettings']['Networks']:
                api('POST', '/networks/' + network + '/disconnect', {'Container': old['Id'], 'Force': False})
                disconnected.append(network)
            created = api('POST', '/containers/create?name=' + name, body)
            new_id = created['Id']
            api('POST', '/containers/' + new_id + '/start')
            current = verify(name, old)
            if current['HostConfig']['LogConfig'] != LOGGING:
                raise RuntimeError('logging configuration did not take effect')
            report = {'target': name, 'result': 'healthy', 'volume': TARGETS[name][0], 'image_id': old['Image'],
                      'logging': LOGGING, 'recreate_and_health_seconds': round(time.time() - started_at, 2),
                      'rollback_container': rollback_name, 'old_container_id': old['Id'], 'new_container_id': new_id}
            (directory / 'result.json').write_text(json.dumps(report, indent=2) + '\n')
            print(json.dumps(report))
        except Exception:
            # Restore the original stopped container and its original named data volume.
            if new_id:
                api('POST', '/containers/' + new_id + '/stop?t=15')
                api('DELETE', '/containers/' + new_id + '?v=false')
            if renamed:
                api('POST', '/containers/' + old['Id'] + '/rename?name=' + name)
            for network in disconnected:
                api('POST', '/networks/' + network + '/connect', {'Container': old['Id'], 'EndpointConfig': {'Aliases': [name, 'postgres']}})
            if stopped:
                api('POST', '/containers/' + old['Id'] + '/start')
            verify(name, old)
            print('logging|failed|original-container-restored|' + name)
            raise


if __name__ == '__main__':
    main()
