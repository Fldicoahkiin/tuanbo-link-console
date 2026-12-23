import hashlib
import importlib.util
import io
import json
from pathlib import Path
import signal
import tarfile
from tempfile import TemporaryDirectory
import unittest
from types import SimpleNamespace
from unittest.mock import patch

HERE = Path(__file__).parent
spec = importlib.util.spec_from_file_location('receive_release', HERE / 'receive-release.py')
module = importlib.util.module_from_spec(spec)
spec.loader.exec_module(module)


def payload(change=None, extra=None, link=None):
    files = {name: ('content:' + name).encode() for name in module.ARTIFACTS}
    manifest = {'revision': 'a' * 40, 'repository': 'Fldicoahkiin/tuanbo-link-console',
                'runId': 500, 'attempt': 1,
                'files': {name: hashlib.sha256(value).hexdigest() for name, value in files.items()},
                'tools': {name: 'b' * 64 for name in module.TOOLS}}
    if change:
        change(manifest, files)
    files['manifest.json'] = json.dumps(manifest).encode()
    data = io.BytesIO()
    with tarfile.open(fileobj=data, mode='w') as archive:
        for name, value in files.items():
            item = tarfile.TarInfo(name)
            item.size = len(value)
            if name == link:
                item.type = tarfile.SYMTYPE
                item.linkname = '/etc/passwd'
            archive.addfile(item, io.BytesIO(value))
        if extra:
            item = tarfile.TarInfo(extra)
            item.size = 1
            archive.addfile(item, io.BytesIO(b'x'))
    return data.getvalue(), manifest, files


def keep(names):
    """Upload only these artifacts while the manifest still lists every digest."""
    def change(manifest, files):
        for name in set(files) - names:
            del files[name]
    return change


class ReceiverTest(unittest.TestCase):
    def test_receive_stream_and_timeout_preserve_boundary(self):
        data, manifest, _ = payload()
        previous_handler = signal.getsignal(signal.SIGALRM)
        with TemporaryDirectory() as folder, patch.object(module, 'ROOT', Path(folder)):
            def start_worker(command, **kwargs):
                job = Path(folder) / 'jobs' / command[-1]
                self.assertEqual((job / 'incoming.tar').read_bytes(), data)
                (job / 'result.json').write_text(json.dumps({'revision': manifest['revision']}))

            with patch.object(module.subprocess, 'run', side_effect=start_worker):
                result = module.receive(io.BytesIO(data))
            self.assertEqual(result['revision'], manifest['revision'])
            self.assertEqual(signal.getsignal(signal.SIGALRM), previous_handler)

        class InterruptedUpload:
            calls = 0

            def read1(self, size):
                self.calls += 1
                if self.calls == 1:
                    return b'partial'
                signal.getsignal(signal.SIGALRM)(signal.SIGALRM, None)

        with TemporaryDirectory() as folder, patch.object(module, 'ROOT', Path(folder)):
            with self.assertRaisesRegex(TimeoutError, 'receiving 7 bytes'):
                module.receive(InterruptedUpload())
            self.assertFalse((Path(folder) / 'jobs').exists())
            self.assertEqual(signal.getsignal(signal.SIGALRM), previous_handler)

    def production(self, folder, files):
        root = Path(folder)
        paths = {'WEBSITE': root / 'website', 'CONSOLE': root / 'console', 'BUNDLE': root / 'opt/index.js',
                 'CONSOLE_BOOTSTRAP': root / 'opt/console-bootstrap.js', 'ROOT': root / 'deploy'}
        paths['ROOT'].mkdir()
        with patch.multiple(module, **paths):
            for name, value in files.items():
                if name == 'manifest.json':
                    continue
                module.installed(name).parent.mkdir(parents=True, exist_ok=True)
                module.installed(name).write_bytes(value)
        return paths

    def test_plan_lists_only_artifacts_missing_from_production(self):
        _, manifest, files = payload()
        changed = {'web/index.html', 'dist/index.js'}
        with TemporaryDirectory() as folder:
            # Production lacks console/console.js entirely and holds older copies of the changed files.
            paths = self.production(folder, {name: value for name, value in files.items() if name not in changed | {'console/console.js'}})
            with patch.multiple(module, **paths):
                (module.WEBSITE / 'index.html').write_bytes(b'old page')
                module.BUNDLE.write_bytes(b'old bundle')
                plan_request = payload(change=keep(set()))[0]
                with patch.object(module, 'check_source') as check, patch.object(module.subprocess, 'run', side_effect=AssertionError('no job')):
                    plan = module.receive(io.BytesIO(plan_request))
                check.assert_called_once()
                self.assertEqual(plan, {'status': 'plan', 'upload': sorted(changed | {'console/console.js'})})
                self.assertFalse((module.ROOT / 'jobs').exists())

    def test_plan_rejects_unreviewed_toolchain_before_upload(self):
        plan_request = payload(change=keep(set()))[0]
        with TemporaryDirectory() as folder, patch.object(module, 'ROOT', Path(folder)), \
                patch.object(module, 'check_source', side_effect=RuntimeError('Deployment tools or proxy require an operator-reviewed update')):
            with self.assertRaisesRegex(RuntimeError, 'operator-reviewed'):
                module.receive(io.BytesIO(plan_request))
            self.assertFalse((Path(folder) / 'jobs').exists())

    def test_partial_upload_reuses_verified_production_copies(self):
        _, manifest, files = payload()
        uploaded = {'web/index.html', 'console/console.js'}
        partial = payload(change=keep(uploaded))[0]
        with TemporaryDirectory() as folder:
            paths = self.production(folder, {name: value for name, value in files.items() if name not in uploaded})
            with patch.multiple(module, **paths):
                def start_worker(command, **kwargs):
                    job = module.ROOT / 'jobs' / command[-1]
                    complete_manifest, complete = module.decode_archive((job / 'incoming.tar').read_bytes())
                    self.assertEqual(complete_manifest, manifest)
                    self.assertEqual(complete, {name: files[name] for name in module.ARTIFACTS})
                    (job / 'result.json').write_text(json.dumps({'revision': manifest['revision']}))

                with patch.object(module.subprocess, 'run', side_effect=start_worker) as worker:
                    module.receive(io.BytesIO(partial))
                worker.assert_called_once()

    def test_ci_client_and_receiver_agree_on_delta_protocol(self):
        ci_spec = importlib.util.spec_from_file_location('deploy_from_ci', HERE / 'deploy-from-ci.py')
        ci = importlib.util.module_from_spec(ci_spec)
        ci_spec.loader.exec_module(ci)
        _, manifest, files = payload()
        artifacts = {name: files[name] for name in module.ARTIFACTS}
        with TemporaryDirectory() as folder:
            paths = self.production(folder, {**artifacts, 'web/site.css': b'previous styles'})
            uploads = []

            def send(data, timeout):
                uploads.append(len(data))
                return module.receive(io.BytesIO(data))

            def start_worker(command, **kwargs):
                job = module.ROOT / 'jobs' / command[-1]
                self.assertEqual(module.decode_archive((job / 'incoming.tar').read_bytes())[1], artifacts)
                (job / 'result.json').write_text(json.dumps({'status': 'success'}))

            with patch.multiple(module, **paths), patch.object(module, 'check_source'), \
                    patch.object(module.subprocess, 'run', side_effect=start_worker):
                self.assertEqual(ci.deliver(send, artifacts, manifest), {'status': 'success'})
            self.assertEqual(len(uploads), 2)

    def test_partial_upload_rejects_changed_production_copy(self):
        _, _, files = payload()
        partial = payload(change=keep({'web/index.html'}))[0]
        with TemporaryDirectory() as folder:
            paths = self.production(folder, files)
            with patch.multiple(module, **paths):
                module.BUNDLE.write_bytes(b'changed since the plan')
                with patch.object(module.subprocess, 'run', side_effect=AssertionError('no job')), \
                        self.assertRaisesRegex(RuntimeError, 'dist/index.js was not uploaded and differs from production'):
                    module.receive(io.BytesIO(partial))
                self.assertFalse((module.ROOT / 'jobs').exists())

    def test_verified_archive_and_known_files_only(self):
        data, expected, files = payload()
        manifest, actual = module.decode_archive(data)
        self.assertEqual(manifest, expected)
        self.assertEqual(actual, {name: files[name] for name in module.ARTIFACTS})

    def test_no_symlink_extra_file_traversal_or_duplicate(self):
        for kwargs in [{'link': 'dist/index.js'}, {'extra': 'dist/index.js'},
                       {'extra': '../escape'}, {'extra': 'root-hook.py'}]:
            with self.subTest(kwargs=kwargs), self.assertRaises(RuntimeError):
                module.decode_archive(payload(**kwargs)[0])

    def test_digest_and_source_validation(self):
        changes = [lambda m, f: f.update({'dist/index.js': b'tampered'}),
                   lambda m, f: m.update(repository='other/repository'),
                   # The repository's name before it moved to Fldicoahkiin.
                   lambda m, f: m.update(repository='JinHe9527/tuanbo-link-console'),
                   lambda m, f: m.update(revision='../../other'),
                   lambda m, f: m.update(runId=True),
                   lambda m, f: m.update(attempt=0),
                   lambda m, f: m['tools'].update({'activate-release.py': 'bad'}),
                   lambda m, f: m.update(extra='not allowed')]
        for change in changes:
            with self.subTest(change=change), self.assertRaises(RuntimeError):
                module.decode_archive(payload(change=change)[0])

    def test_bounded_archive_and_members(self):
        with self.assertRaisesRegex(RuntimeError, 'limit'):
            module.decode_archive(b'x' * (module.MAX_ARCHIVE + 1))
        with self.assertRaisesRegex(RuntimeError, 'member'):
            module.decode_archive(payload(change=lambda m, f: f.update({'dist/index.js': b'x' * 2_000_001}))[0])

    def test_policy_requires_installed_tools_and_reviewed_proxy(self):
        _, manifest, _ = payload()
        policy = {'nginxSha256': 'c' * 64, 'consoleNginxSha256': 'e' * 64}
        module.verify_policy(manifest, policy, manifest['tools'], 'c' * 64, 'e' * 64, None)
        with self.assertRaisesRegex(RuntimeError, 'operator-reviewed'):
            module.verify_policy(manifest, policy, {}, 'c' * 64, 'e' * 64, None)
        with self.assertRaisesRegex(RuntimeError, 'operator-reviewed'):
            module.verify_policy(manifest, policy, manifest['tools'], 'd' * 64, 'e' * 64, None)
        with self.assertRaisesRegex(RuntimeError, 'operator-reviewed'):
            module.verify_policy(manifest, policy, manifest['tools'], 'c' * 64, 'f' * 64, None)

    def test_no_replay_or_older_run_but_failed_attempt_can_retry(self):
        _, manifest, _ = payload()
        previous = {'runId': 500, 'attempt': 1}
        with self.assertRaisesRegex(RuntimeError, 'superseded'):
            module.verify_policy(manifest, {'nginxSha256': 'c', 'consoleNginxSha256': 'e'}, manifest['tools'], 'c', 'e', previous)
        manifest['runId'] = 499
        manifest['attempt'] = 10
        with self.assertRaisesRegex(RuntimeError, 'superseded'):
            module.verify_policy(manifest, {'nginxSha256': 'c', 'consoleNginxSha256': 'e'}, manifest['tools'], 'c', 'e', previous)
        manifest.update(runId=500, attempt=2)
        module.verify_policy(manifest, {'nginxSha256': 'c', 'consoleNginxSha256': 'e'}, manifest['tools'], 'c', 'e', previous)

    def run_job(self, fail=None, healthy=True, leftover=None, tamper=None):
        """Run one deployment against a temporary server; `fail` names the tool that raises before changing anything."""
        folder = TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        root = Path(folder.name)
        job = root / 'job'
        job.mkdir()
        tools = {name: root / name for name in module.TOOLS}
        for tool in tools.values():
            tool.write_text('trusted operator-installed tool')
        data, manifest, files = payload(change=lambda m, f: m.update(tools={name: module.digest(p) for name, p in tools.items()}))
        (job / 'incoming.tar').write_bytes(data)
        paths = {'ROOT': root, 'TOOLS': tools, 'POLICY': root / 'policy.json', 'NGINX': root / 'nginx.conf',
                 'CONSOLE_NGINX': root / 'console-nginx.conf', 'ENVIRONMENT': root / 'environment', 'BUNDLE': root / 'bundle.js',
                 'WEBSITE': root / 'website', 'CONSOLE': root / 'console-site', 'CONSOLE_MAINTENANCE': root / 'console-maintenance'}
        for name in ['NGINX', 'CONSOLE_NGINX', 'ENVIRONMENT', 'BUNDLE']:
            paths[name].write_text('previous ' + name)
        paths['CONSOLE'].mkdir()
        for name in module.CONSOLE_FILES:
            (paths['CONSOLE'] / name).write_text('previous ' + name)
        paths['POLICY'].write_text(json.dumps({'nginxSha256': module.digest(paths['NGINX']), 'consoleNginxSha256': module.digest(paths['CONSOLE_NGINX'])}))
        targets = {'activate-release.py': {'dist/index.js': paths['BUNDLE']},
                   'publish-console.py': {'console/' + name: paths['CONSOLE'] / name for name in module.CONSOLE_FILES},
                   'publish-website.py': {'web/' + name: paths['WEBSITE'] / name for name in module.STATIC}}
        if leftover:
            paths['CONSOLE_MAINTENANCE'].write_text(leftover)
        closed = {}
        started = []

        def execute(name, *args):
            closed[name] = paths['CONSOLE_MAINTENANCE'].exists()
            if name == 'activate-release.py' and tamper:
                paths[tamper].write_text('changed by the release')
            if name == fail:
                raise RuntimeError(name + ' failed')
            for artifact, target in targets[name].items():
                target.parent.mkdir(parents=True, exist_ok=True)
                target.write_bytes(files[artifact])
            return {'backup': '/verified/' + name}

        def systemctl(command, **kwargs):
            if command[1] == 'start':
                started.append(command[2])
            return SimpleNamespace(returncode=0, stdout='loaded' if command[2] == 'tblink-console-health.service' else 'not-found')

        error = None
        with patch.multiple(module, **paths), patch.object(module, 'execute', side_effect=execute), \
                patch.object(module, 'service_healthy', return_value=healthy), patch.object(module.subprocess, 'run', side_effect=systemctl):
            try:
                module.activate_job(job)
            except RuntimeError as raised:
                error = str(raised)
        return SimpleNamespace(root=root, job=job, error=error, closed=closed, started=started, manifest=manifest,
                               maintenance=paths['CONSOLE_MAINTENANCE'].exists())

    def test_complete_deployment_records_success_and_reopens_console_before_the_website(self):
        run = self.run_job()
        self.assertIsNone(run.error)
        self.assertEqual(run.closed, {'activate-release.py': True, 'publish-console.py': True, 'publish-website.py': False})
        self.assertFalse(run.maintenance)
        self.assertEqual(run.started, ['tblink-console-health.timer'])
        result = json.loads((run.job / 'result.json').read_text())
        self.assertEqual(result['files'], run.manifest['files'])
        self.assertEqual(json.loads((run.root / 'last-success.json').read_text()), result)

    def test_failed_website_leaves_console_open(self):
        run = self.run_job(fail='publish-website.py')
        self.assertEqual(run.error, 'publish-website.py failed')
        self.assertFalse(run.maintenance)
        self.assertEqual(run.started, ['tblink-console-health.timer'])
        self.assertTrue((run.job / 'runtime-result.json').exists())
        self.assertFalse((run.job / 'result.json').exists())
        self.assertFalse((run.root / 'last-success.json').exists())

    def test_rolled_back_service_reopens_console(self):
        run = self.run_job(fail='activate-release.py')
        self.assertEqual(run.error, 'activate-release.py failed')
        self.assertFalse(run.maintenance)
        self.assertEqual(run.started, ['tblink-console-health.timer'])
        self.assertNotIn('publish-website.py', run.closed)

    def test_unhealthy_service_keeps_console_closed(self):
        run = self.run_job(fail='activate-release.py', healthy=False)
        self.assertTrue(run.maintenance)
        self.assertEqual(run.started, [])
        self.assertEqual(json.loads((run.job / 'maintenance-kept.json').read_text()), {'reason': 'Licensing service is not healthy'})

    def test_changed_protected_configuration_keeps_console_closed(self):
        for name in ['NGINX', 'CONSOLE_NGINX', 'ENVIRONMENT']:
            with self.subTest(name=name):
                run = self.run_job(tamper=name)
                self.assertEqual(run.error, 'Protected production configuration changed')
                self.assertTrue(run.maintenance)
                self.assertNotIn('publish-website.py', run.closed)

    def test_new_service_with_old_console_pages_stays_closed(self):
        run = self.run_job(fail='publish-console.py')
        self.assertTrue(run.maintenance)
        self.assertEqual(run.started, [])
        self.assertEqual(json.loads((run.job / 'maintenance-kept.json').read_text()), {'reason': 'Service and console pages come from different releases'})
        self.assertNotIn('publish-website.py', run.closed)

    def test_leftover_maintenance_refuses_the_next_release(self):
        run = self.run_job(leftover='b' * 40)
        self.assertRegex(run.error, 'already active')
        self.assertEqual(run.closed, {})
        self.assertEqual((run.root / 'console-maintenance').read_text(), 'b' * 40)


if __name__ == '__main__':
    unittest.main()
