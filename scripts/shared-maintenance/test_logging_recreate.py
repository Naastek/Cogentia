import copy
import importlib.util
from pathlib import Path
import unittest

spec = importlib.util.spec_from_file_location('recreate', Path(__file__).with_name('recreate-postgres-logging.py'))
module = importlib.util.module_from_spec(spec)
spec.loader.exec_module(module)


class LoggingConfigTest(unittest.TestCase):
    name = 'stoka-postgres-1'

    def fixture(self):
        return {'Image': 'sha256:immutable', 'Config': {'Image': 'postgres:16', 'Env': ['POSTGRES_PASSWORD=fixture-only'], 'Labels': {'release': 'existing'}},
                'HostConfig': {'Binds': ['stoka_db-data:/var/lib/postgresql/data:rw'], 'LogConfig': {'Type': 'json-file', 'Config': {}}, 'PortBindings': {}, 'AutoRemove': False},
                'Mounts': [{'Type': 'volume', 'Name': 'stoka_db-data', 'Destination': '/var/lib/postgresql/data'}],
                'NetworkSettings': {'Networks': {'stoka_default': {}}}}

    def test_preserves_credentials_volume_and_image_identity_without_mutating_original(self):
        old = self.fixture()
        original = copy.deepcopy(old)
        body = module.create_body(old, self.name)
        self.assertEqual(body['Env'], old['Config']['Env'])
        self.assertEqual(body['HostConfig']['Binds'], old['HostConfig']['Binds'])
        self.assertEqual(body['Image'], old['Image'])
        self.assertEqual(body['HostConfig']['LogConfig'], module.LOGGING)
        self.assertEqual(old, original)

    def test_wrong_volume_or_extra_mount_is_refused(self):
        old = self.fixture()
        old['Mounts'][0]['Name'] = 'another-production-volume'
        with self.assertRaises(ValueError):
            module.create_body(old, self.name)
        old = self.fixture()
        old['Mounts'].append({'Type': 'bind'})
        with self.assertRaises(ValueError):
            module.create_body(old, self.name)

    def test_unexpected_published_port_is_refused(self):
        old = self.fixture()
        old['HostConfig']['PortBindings'] = {'5432/tcp': [{'HostPort': '5432'}]}
        with self.assertRaises(ValueError):
            module.create_body(old, self.name)


if __name__ == '__main__':
    unittest.main()
