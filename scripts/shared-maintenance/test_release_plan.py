import importlib.util,pathlib,unittest
p=pathlib.Path(__file__).with_name('cogentia-release-retention-plan.py');spec=importlib.util.spec_from_file_location('planner',p);m=importlib.util.module_from_spec(spec);spec.loader.exec_module(m)
class PolicyTests(unittest.TestCase):
 def items(self):return [dict(id=str(i),valid=True,special=False,shas=[str(i)]) for i in range(6,0,-1)]
 def test_latest_four(self):self.assertEqual([x['id'] for x in m.select(self.items(),set(),{})],['2','1'])
 def test_current_previous(self):self.assertEqual([x['id'] for x in m.select(self.items(),{'2'}, {})],['1'])
 def test_pin(self):self.assertEqual([x['id'] for x in m.select(self.items(),set(),{'1':'audit'})],['2'])
 def test_special(self):
  a=self.items();a[-1]['special']=True;self.assertEqual([x['id'] for x in m.select(a,set(),{})],['2'])
 def test_invalid_never_deleted(self):
  a=self.items();a[-1]['valid']=False;self.assertEqual([x['id'] for x in m.select(a,set(),{})],['2'])
 def test_invalid_recent_does_not_displace_valid_recovery_point(self):
  a=self.items();a[0]['valid']=False;self.assertEqual([x['id'] for x in m.select(a,set(),{})],['1'])
 def test_insufficient_recovery_points(self):
  with self.assertRaises(RuntimeError):m.select(self.items()[:3],set(),{})
if __name__=='__main__':unittest.main()
