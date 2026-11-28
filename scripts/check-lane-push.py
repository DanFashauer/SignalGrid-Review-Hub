"""Run31 preserved push and strict-refusal UNIT assertions on current public source."""
from pathlib import Path
import argparse
import json
import os
import re
import shutil
import stat
import sys
import unittest


class StepSummaryProgress:
    """Small public progress records, not a test or owned-process verdict.

    Both enclosing Node callers capture output until this child returns. The
    runner's existing per-step summary file survives their encompassing timeout.
    It is consumed after the step; hard runner loss still need not publish it.
    """
    def __init__(self):
        self.fd = self.directory = None
        self.written = 0
        channel = os.environ.get('GITHUB_STEP_SUMMARY')
        if not channel:
            return
        try:
            target = Path(channel)
            temporary = Path(os.environ.get('RUNNER_TEMP', ''))
            if os.environ.get('GITHUB_ACTIONS') != 'true' or not target.is_absolute() or not temporary.is_absolute():
                raise RuntimeError('Runner-owned summary context required')
            temporary = temporary.resolve(strict=True)
            root = temporary.stat()
            parent = target.parent.resolve(strict=True)
            if not stat.S_ISDIR(root.st_mode) or root.st_uid != os.getuid() or root.st_mode & 0o022 or (parent != temporary and temporary not in parent.parents):
                raise RuntimeError('Summary must remain inside the owned runner temporary directory')
            self.parent, self.name = parent, target.name
            self.directory = os.open(parent, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW | os.O_NONBLOCK)
            self.fd = os.open(self.name, os.O_WRONLY | os.O_APPEND | os.O_NOFOLLOW | os.O_NONBLOCK, dir_fd=self.directory)
            self.check()
            self.write('### Lane original push progress\n'
                'Starts are progress only, not passes or a parent-terminal/closure verdict.\n')
        except BaseException:
            self.close()
            raise

    def check(self):
        directory, named_directory = os.fstat(self.directory), self.parent.lstat()
        opened, named = os.fstat(self.fd), os.stat(self.name, dir_fd=self.directory, follow_symlinks=False)
        same = lambda a, b: (a.st_dev, a.st_ino, a.st_uid, a.st_mode, a.st_nlink) == (b.st_dev, b.st_ino, b.st_uid, b.st_mode, b.st_nlink)
        if not stat.S_ISDIR(directory.st_mode) or directory.st_uid != os.getuid() or directory.st_mode & 0o022 or not same(directory, named_directory):
            raise RuntimeError('Summary directory identity changed')
        if not stat.S_ISREG(opened.st_mode) or opened.st_uid != os.getuid() or opened.st_nlink != 1 or opened.st_mode & 0o022 or not same(opened, named):
            raise RuntimeError('Summary must be the same owned single-link regular file')
        return opened

    def write(self, text):
        if self.fd is None:
            return
        raw = text.encode('ascii')
        # GitHub has a 1MiB per-step ceiling. This fixed31-case contribution is
        # additionally bounded to32KiB and contains no output, paths or errors.
        if self.written + len(raw) > 32 * 1024 or self.check().st_size + len(raw) > 1024 * 1024:
            raise RuntimeError('Summary progress limit exceeded')
        if os.write(self.fd, raw) != len(raw):
            raise RuntimeError('Summary progress write incomplete')
        os.fsync(self.fd)
        self.check()
        self.written += len(raw)

    def started(self, number, identifier):
        if self.fd is None:
            return
        if not re.fullmatch(r'[A-Za-z_][A-Za-z0-9_.]{0,191}', identifier):
            identifier = 'unrecognized_test'
        self.write('- `lane-push START %d %s`\n' % (number, identifier))

    def returned(self, result):
        self.write('- `lane-push SUITE_RETURNED tests=%d failures=%d errors=%d skips=%d`\n' %
            (result.testsRun, len(result.failures), len(result.errors), len(result.skipped)))

    def close(self):
        for name in ('fd', 'directory'):
            descriptor = getattr(self, name)
            if descriptor is not None:
                os.close(descriptor)
                setattr(self, name, None)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--source-root', required=True, type=Path)
    parser.add_argument('--node', required=True, type=Path)
    parser.add_argument('--artifact-root', required=True, type=Path)
    args = parser.parse_args()
    source = args.source_root.resolve(strict=True)
    if source != Path(__file__).resolve().parent.parent:
        raise RuntimeError('The public runner must use its own current source root')
    artifacts = args.artifact_root.resolve(strict=True)
    info = artifacts.lstat()
    if not stat.S_ISDIR(info.st_mode) or info.st_uid != os.getuid() or info.st_mode & 0o077:
        raise RuntimeError('A unique owned private fixture directory is required')
    node = args.node.resolve(strict=True)
    git = shutil.which('git')
    if not git:
        raise RuntimeError('The existing local Git executable is required')
    os.environ.update(PUSH_RESULT_SOURCE_ROOT=str(source), SG_CHECK_NODE=str(node),
        SG_CHECK_GIT=str(Path(git).resolve(strict=True)), SG_CHECK_ARTIFACT_ROOT=str(artifacts))
    fixtures = source / 'scripts/test-fixtures'
    sys.path.insert(0, str(fixtures))
    from kernel_network_denial import enforce_network_denial
    enforce_network_denial()
    sys.path.insert(0, str(fixtures / 'lane-push'))
    import raw_capture_fixture_adapter
    raw_capture_fixture_adapter.install()
    # The immutable real socket assertion remains one of these exact 31 tests.
    suite = unittest.defaultTestLoader.loadTestsFromName('test_original_push_terminal')
    progress, unavailable_noted = None, False

    def summary_unavailable():
        nonlocal progress, unavailable_noted
        if progress is not None:
            try:
                progress.close()
            except OSError:
                pass
        progress = None
        if not unavailable_noted:
            unavailable_noted = True
            try:
                # unittest writes an unfinished case line on stderr in
                # startTest; a diagnostic there would corrupt its real parser.
                sys.stdout.write('lane-push summary unavailable; original test verdict controls\n')
                sys.stdout.flush()
            except OSError:
                pass

    def publish(method, *arguments):
        if progress is not None:
            try:
                getattr(progress, method)(*arguments)
            except (OSError, RuntimeError):
                summary_unavailable()

    try:
        progress = StepSummaryProgress()
    except (OSError, RuntimeError, ValueError):
        summary_unavailable()
    try:
        class ProgressResult(unittest.TextTestResult):
            def startTest(self, test):
                super().startTest(test)
                if progress is not None and progress.fd is not None:
                    identifier = test.id()  # Test code is outside the diagnostic exception boundary.
                    publish('started', self.testsRun, identifier)
        result = unittest.TextTestRunner(verbosity=2, resultclass=ProgressResult).run(suite)
        publish('returned', result)
    finally:
        if progress is not None:
            try:
                progress.close()
            except OSError:
                summary_unavailable()
    summary = {'tests': result.testsRun, 'failures': len(result.failures),
        'errors': len(result.errors), 'skips': len(result.skipped), 'success': result.wasSuccessful(),
        'fixture_only': True, 'not_native_coding_or_delivery': True}
    with (artifacts / 'python-result.json').open('x') as stream:
        json.dump(summary, stream, sort_keys=True); stream.write('\n'); stream.flush(); os.fsync(stream.fileno())
    return 0 if result.wasSuccessful() and result.testsRun == 31 and not result.skipped else 1


if __name__ == '__main__':
    raise SystemExit(main())
