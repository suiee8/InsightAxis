"""Synthetic boundary fixtures only. No example in these tests contributes to scores."""
import unittest
from pathlib import Path
import numpy as np
if not Path(__file__).with_name("candles.py").exists():
    import prepare
from candles import checked
from boundary import available, features, outcomes
from audit import initial, add_training, minute, forecast, read


def fixture():
    a = np.ones((1020,12))
    a[:,0] = 100+np.arange(len(a))%8
    a[:,3] = a[:,0]+.25
    a[:,1],a[:,2] = a[:,0]+1,a[:,0]-1
    a[:,4:9] = [2,210,2,1,105]
    a[:,9:11] = a[:,3,None]
    a[:,11] = .0001
    return a


class Boundaries(unittest.TestCase):
    def test_future_poison(self):
        a = fixture()
        t = np.array([780])
        x,s = features(a,a,t)
        for index in (720,779,780,839,840):
            b = a.copy()
            b[index:] = np.nan
            self.assertTrue(available(b,t)[0])
            for own,peer in ((a,b),(b,a),(b,b)):
                y,v = features(own,peer,t)
                np.testing.assert_array_equal(y,x)
                np.testing.assert_array_equal(s,v)
        a[719,4] = 0
        self.assertFalse(available(a,t)[0])
        with self.assertRaises(ValueError):
            features(a,a,t)

    def test_outcomes(self):
        a,t = fixture(),np.array([780])
        a[839,3] = a[780,0]
        a[810,4] = 0
        ret,gap,inside = outcomes(a,t)
        self.assertTrue(available(a,t)[0] and inside[0] and not gap[0])
        self.assertEqual(ret[0],0)
        a[839,3] = np.nan
        self.assertTrue(available(a,t)[0] and np.isnan(outcomes(a,t)[0][0]))

    def test_timestamp(self):
        a = np.array([[0,1,2,1,2,1,59999,1,1,1,1,0]],float)
        checked(a,"klines",0,60000)
        for field in (0,6):
            x = a.copy()
            x[0,field] += 1
            with self.assertRaises(ValueError):
                checked(x,"klines",0,60000)

    def test_training_cutoff(self):
        stats = read(1,"stats")
        rows = read(1,"hour")
        stats[0]["last"] = minute(2)+1
        with self.assertRaisesRegex(ValueError,"overlap"):
            add_training(initial(),stats,rows,minute(1),minute(2))
        rows[0]["minute"] = minute(2)-55
        with self.assertRaisesRegex(ValueError,"overlap"):
            add_training(initial(),read(1,"stats"),rows,minute(1),minute(2))

    def test_scaling_and_features_are_independent_of_other_test_rows(self):
        state = initial()
        for j in range(1,6):
            add_training(state,read(j,"stats"),read(j,"hour"),minute(j),minute(j+1))
        t = np.array([minute(6)+780,minute(6)+840])
        m = np.array([0,0])
        x = np.ones((2,69),np.int8)
        first = forecast(state["call"],x,t,m,minute(6))
        x[1] = -125
        second = forecast(state["call"],x,t,m,minute(6))
        for k in first:
            self.assertEqual(first[k][0],second[k][0])
        with self.assertRaises(ValueError):
            forecast(state["call"],x,t-60,m,minute(6))

    def test_interval(self):
        a = fixture()
        with self.assertRaises(ValueError):
            available(a,np.array([779]))
        with self.assertRaises(ValueError):
            features(a,a,np.array([1081]))
        self.assertTrue(available(a[:720],np.array([780]))[0])
        x,_ = features(a[:720],a[:720],np.array([780]))
        self.assertEqual(x.shape,(1,69))


if __name__=="__main__":
    unittest.main(verbosity=2)
